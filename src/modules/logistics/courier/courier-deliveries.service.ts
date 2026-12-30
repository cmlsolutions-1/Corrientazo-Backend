import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In, type Repository } from 'typeorm'
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js'
import type { Page } from '../../../common/pagination/page.dto.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import {
  ACTIVE_ORDER_STATUSES,
  CustomerOrder,
  type OrderStatus,
} from '../../ordering/entities/customer-order.entity.js'
import { OrderEvent } from '../../ordering/entities/order-event.entity.js'
import { ORDER_EVENTS, OrderStatusChangedEvent } from '../../ordering/events/order-events.js'
import type { DeferredEvent } from '../../ordering/order-lifecycle.hooks.js'
import { canTransition } from '../../ordering/order-state-machine.js'
import { applyStatusChange } from '../../ordering/orders/order-status-change.js'
import {
  type CourierDeliveriesQueryDto,
  type CourierDeliveryDto,
  NAVIGATION_PROVIDER_LABEL,
  type NavigationProvider,
} from '../dto/courier.dto.js'
import type { Courier } from '../entities/courier.entity.js'
import { Delivery, FAILURE_REASON_LABEL, type FailureReason } from '../entities/delivery.entity.js'
import { DELIVERY_EVENTS, DeliveryFailedEvent } from '../events/delivery-events.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { matchesQr, newQrToken, type QrStage } from '../qr/order-qr.js'
import { CourierAssignmentService } from '../admin/courier-assignment.service.js'
import { DeliveryAssignmentRejection } from '../entities/assignment-rejection.entity.js'
import { CourierProfileService } from './courier-profile.service.js'
import { chatWindow } from '../chat/chat-rules.js'
import { COURIER_DELIVERY_RELATIONS, toCourierDeliveryDto } from './courier.mapper.js'

const HISTORY_STATUSES = ['DELIVERED', 'NOT_RECEIVED'] as const satisfies readonly OrderStatus[]
const TERMINAL: readonly OrderStatus[] = ['DELIVERED', 'NOT_RECEIVED', 'REJECTED', 'CANCELLED']

interface Locked {
  delivery: Delivery
  order: CustomerOrder
}

/**
 * La ruta del domiciliario (`CourierWorkspace` del frontend): aceptar, navegar, recoger con el QR
 * del restaurante, entregar con el QR del cliente o reportar que no se recibió.
 *
 * Cada acción bloquea la fila de `delivery` (`FOR UPDATE`) y la condición se vuelve a exigir en el
 * `UPDATE` (`picked_up_at IS NULL`, `delivered_at IS NULL`): de dos escaneos simultáneos, uno
 * gana y el otro recibe 409 sin cambiar nada. Una entrega de otro domiciliario es 404.
 */
@Injectable()
export class CourierDeliveriesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Delivery) private readonly deliveries: Repository<Delivery>,
    @InjectRepository(AppUser) private readonly users: Repository<AppUser>,
    private readonly profiles: CourierProfileService,
    private readonly events: EventEmitter2,
    private readonly assignments: CourierAssignmentService,
  ) {}

  async list(userId: string, query: CourierDeliveriesQueryDto): Promise<Page<CourierDeliveryDto>> {
    const courier = await this.profiles.courierOf(userId)
    const history = query.scope === 'history'
    const [rows, total] = await this.deliveries.findAndCount({
      where: {
        courierId: courier.id,
        order: { status: In(history ? HISTORY_STATUSES : ACTIVE_ORDER_STATUSES) },
      },
      relations: COURIER_DELIVERY_RELATIONS,
      // Ruta en orden de llegada (FIFO); historial del más reciente.
      order: history
        ? { order: { createdAt: 'DESC', orderNumber: 'DESC' } }
        : { order: { createdAt: 'ASC', orderNumber: 'ASC' } },
      take: query.limit,
      skip: query.offset,
    })
    const names = await this.customerNames(rows.map((row) => row.order!.customerId))
    return {
      items: rows.map((row) =>
        toCourierDeliveryDto(
          row as Delivery & { order: CustomerOrder },
          names.get(row.order!.customerId),
        ),
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  /**
   * Un servicio de la ruta. El teléfono del cliente solo sale aquí y solo mientras el pedido va en
   * camino (la misma ventana del chat): nunca en la lista ni en el historial.
   */
  async detail(userId: string, orderId: string): Promise<CourierDeliveryDto> {
    const courier = await this.profiles.courierOf(userId)
    return this.load(courier, orderId, true)
  }

  /** ASSIGNED → ACCEPTED. Después de aceptar ya no se rechaza: se reporta una novedad (D-5). */
  async accept(userId: string, orderId: string): Promise<CourierDeliveryDto> {
    const courier = await this.profiles.courierOf(userId)
    await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (TERMINAL.includes(order.status)) throw LogisticsErrors.deliveryClosed()
      if (delivery.assignmentStatus !== 'ASSIGNED') throw LogisticsErrors.assignmentNotPending()
      await manager.update(
        Delivery,
        { orderId },
        { assignmentStatus: 'ACCEPTED', acceptedAt: () => 'now()' },
      )
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'ASSIGNMENT_ACCEPTED',
        actorUserId: userId,
        description: 'Asignación aceptada',
      })
    })
    return this.load(courier, orderId)
  }

  /**
   * D-5: rechaza una asignación que todavía no aceptó, con motivo. Queda la constancia (quién,
   * cuándo y por qué) y el evento ASSIGNMENT_REJECTED, y el pedido pasa al siguiente domiciliario
   * disponible (sin los que ya lo rechazaron) o, si no queda ninguno, al admin. Todo en una
   * transacción con la entrega bloqueada: un rechazo y una aceptación simultáneos no se cruzan.
   * Después, el pedido ya no es suyo (404).
   */
  async reject(userId: string, orderId: string, reason: string): Promise<void> {
    const courier = await this.profiles.courierOf(userId)
    const deferred = await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (TERMINAL.includes(order.status) || order.status === 'ON_THE_WAY') {
        throw LogisticsErrors.deliveryClosed()
      }
      if (delivery.assignmentStatus !== 'ASSIGNED') throw LogisticsErrors.rejectNotAllowed()
      await manager.insert(DeliveryAssignmentRejection, { orderId, courierId: courier.id, reason })
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'ASSIGNMENT_REJECTED',
        actorUserId: userId,
        description: `Asignación rechazada por el domiciliario: ${reason}`,
        metadata: { courierId: courier.id },
      })
      return this.assignments.reassignAfterRejection(manager, order, courier.id, userId)
    })
    for (const event of deferred) this.events.emit(event.name, event.payload)
  }

  /** Abrió la ruta en Google Maps o Waze: solo queda en el historial. */
  async navigationStarted(
    userId: string,
    orderId: string,
    provider: NavigationProvider,
  ): Promise<void> {
    const courier = await this.profiles.courierOf(userId)
    await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (TERMINAL.includes(order.status)) throw LogisticsErrors.deliveryClosed()
      if (delivery.assignmentStatus !== 'ACCEPTED') throw LogisticsErrors.assignmentNotAccepted()
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'NAVIGATION_STARTED',
        actorUserId: userId,
        description: `Navegación abierta en ${NAVIGATION_PROVIDER_LABEL[provider]}`,
        metadata: { provider },
      })
    })
  }

  /** Recogida con el QR del restaurante: READY → ON_THE_WAY y nace el QR de entrega. */
  async pickup(userId: string, orderId: string, qr: string): Promise<CourierDeliveryDto> {
    const courier = await this.profiles.courierOf(userId)
    const change = await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (delivery.pickedUpAt) throw LogisticsErrors.pickupAlreadyVerified()
      if (delivery.assignmentStatus !== 'ACCEPTED') throw LogisticsErrors.assignmentNotAccepted()
      if (order.status !== 'READY') throw LogisticsErrors.notReadyForPickup()
      this.verifyQr(qr, 'pickup', orderId, delivery.pickupQrToken)

      await this.markOnce(manager, orderId, 'picked_up_at', {
        pickedUpAt: () => 'now()',
        deliveryQrToken: newQrToken(),
      })
      return this.changeStatus(manager, order, 'ON_THE_WAY', userId, {
        eventType: 'PICKUP_VERIFIED',
        description: 'Recogida verificada con QR del restaurante',
      })
    })
    this.emit(change)
    return this.load(courier, orderId)
  }

  /** Entrega con el QR del cliente: DELIVERED y queda lista para liquidación. */
  async complete(userId: string, orderId: string, qr: string): Promise<CourierDeliveryDto> {
    const courier = await this.profiles.courierOf(userId)
    const change = await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (delivery.deliveredAt) throw LogisticsErrors.deliveryAlreadyVerified()
      if (order.status !== 'ON_THE_WAY' || !delivery.pickedUpAt) {
        throw LogisticsErrors.notPickedUp()
      }
      this.verifyQr(qr, 'delivery', orderId, delivery.deliveryQrToken)

      await this.markOnce(manager, orderId, 'delivered_at', { deliveredAt: () => 'now()' })
      const result = await this.changeStatus(
        manager,
        order,
        'DELIVERED',
        userId,
        {
          eventType: 'DELIVERY_VERIFIED',
          description: 'Entrega verificada con QR del cliente; servicio listo para liquidación',
        },
        { financesPostedAt: () => 'now()' },
      )
      await clearLocationIfIdle(manager, courier.id)
      return result
    })
    this.emit(change)
    return this.load(courier, orderId)
  }

  /**
   * NO_RECIBIDO (D-4, provisional y conservador): solo registra el motivo y deja el caso pendiente
   * de revisión del admin (`failed_at` sin `failure_resolved_at`). No devuelve inventario (la
   * comida ya salió), no marca finanzas ni toca pagos: eso se decide al resolver el caso.
   */
  async fail(userId: string, orderId: string, reason: FailureReason): Promise<CourierDeliveryDto> {
    const courier = await this.profiles.courierOf(userId)
    const name = (await this.users.findOneByOrFail({ id: userId })).fullName
    const change = await this.dataSource.transaction(async (manager) => {
      const { delivery, order } = await this.lockOwn(manager, courier, orderId)
      if (order.status !== 'ON_THE_WAY' || !delivery.pickedUpAt || delivery.failedAt) {
        throw LogisticsErrors.failNotAllowed()
      }
      await this.markOnce(manager, orderId, 'failed_at', {
        failureReason: reason,
        failedAt: () => 'now()',
      })
      const result = await this.changeStatus(manager, order, 'NOT_RECEIVED', userId, {
        eventType: 'DELIVERY_FAILED',
        description: `Entrega no completada: ${FAILURE_REASON_LABEL[reason]}. Reportado por ${name}`,
        metadata: { reason },
      })
      await clearLocationIfIdle(manager, courier.id)
      result.deferred.push({
        name: DELIVERY_EVENTS.failed,
        payload: new DeliveryFailedEvent(
          orderId,
          courier.id,
          order.customerId,
          order.restaurantId,
          reason,
        ),
      })
      return result
    })
    this.emit(change)
    return this.load(courier, orderId)
  }

  private async lockOwn(
    manager: EntityManager,
    courier: Courier,
    orderId: string,
  ): Promise<Locked> {
    const delivery = await manager.findOne(Delivery, {
      where: { orderId, courierId: courier.id },
      lock: { mode: 'pessimistic_write' },
    })
    if (!delivery) throw LogisticsErrors.deliveryNotFound()
    const order = await manager.findOneByOrFail(CustomerOrder, { id: orderId })
    return { delivery, order }
  }

  private verifyQr(qr: string, stage: QrStage, orderId: string, token: string | null): void {
    if (!matchesQr(qr, stage, orderId, token)) throw LogisticsErrors.invalidQr(stage)
  }

  /** `UPDATE delivery … WHERE <columna> IS NULL`: la segunda vez no cambia nada. */
  private async markOnce(
    manager: EntityManager,
    orderId: string,
    column: 'picked_up_at' | 'delivered_at' | 'failed_at',
    set: QueryDeepPartialEntity<Delivery>,
  ): Promise<void> {
    const result = await manager
      .createQueryBuilder()
      .update(Delivery)
      .set(set)
      .where(`order_id = :orderId AND ${column} IS NULL`, { orderId })
      .execute()
    if (result.affected !== 1) {
      throw column === 'picked_up_at'
        ? LogisticsErrors.pickupAlreadyVerified()
        : column === 'delivered_at'
          ? LogisticsErrors.deliveryAlreadyVerified()
          : LogisticsErrors.failNotAllowed()
    }
  }

  private async changeStatus(
    manager: EntityManager,
    order: CustomerOrder,
    to: OrderStatus,
    userId: string,
    event: Pick<OrderEvent, 'eventType' | 'description'> & { metadata?: Record<string, string> },
    extra: QueryDeepPartialEntity<CustomerOrder> = {},
  ): Promise<{ statusChanged: OrderStatusChangedEvent; deferred: DeferredEvent[] }> {
    if (!canTransition(order.status, to, 'COURIER')) throw LogisticsErrors.deliveryClosed()
    await applyStatusChange(manager, order, to, userId, extra)
    await manager.insert(OrderEvent, { orderId: order.id, actorUserId: userId, ...event })
    return {
      statusChanged: new OrderStatusChangedEvent(
        order.id,
        order.orderNumber,
        order.customerId,
        order.restaurantId,
        order.status,
        to,
        userId,
        'COURIER',
      ),
      deferred: [],
    }
  }

  private emit(change: { statusChanged: OrderStatusChangedEvent; deferred: DeferredEvent[] }) {
    this.events.emit(ORDER_EVENTS.statusChanged, change.statusChanged)
    for (const event of change.deferred) this.events.emit(event.name, event.payload)
  }

  private async load(
    courier: Courier,
    orderId: string,
    withPhone = false,
  ): Promise<CourierDeliveryDto> {
    const delivery = await this.deliveries.findOne({
      where: { orderId, courierId: courier.id },
      relations: COURIER_DELIVERY_RELATIONS,
    })
    if (!delivery) throw LogisticsErrors.deliveryNotFound()
    const names = await this.customerNames([delivery.order!.customerId])
    const open = withPhone && chatWindow(delivery.order!.status, delivery.pickedUpAt) === 'OPEN'
    const phone = open
      ? ((
          await this.users.findOne({
            select: { id: true, phone: true },
            where: { id: delivery.order!.customerId },
          })
        )?.phone ?? null)
      : null
    return toCourierDeliveryDto(
      delivery as Delivery & { order: CustomerOrder },
      names.get(delivery.order!.customerId),
      phone,
    )
  }

  private async customerNames(ids: readonly string[]): Promise<Map<string, AppUser>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const users = await this.users.find({
      where: { id: In(unique) },
      select: { id: true, fullName: true },
    })
    return new Map(users.map((user) => [user.id, user]))
  }
}

/**
 * ADR-25: la posición se borra al entregar (o al no completar la entrega), salvo que el
 * domiciliario siga llevando otro pedido EN_CAMINO cuyo cliente la está viendo.
 */
async function clearLocationIfIdle(manager: EntityManager, courierId: string): Promise<void> {
  await manager.query(
    `UPDATE courier
     SET current_latitude = NULL, current_longitude = NULL,
         location_accuracy_m = NULL, location_updated_at = NULL
     WHERE id = $1 AND location_updated_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM delivery d JOIN customer_order o ON o.id = d.order_id
                       WHERE d.courier_id = $1 AND o.status = 'ON_THE_WAY')`,
    [courierId],
  )
}
