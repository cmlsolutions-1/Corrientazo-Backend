import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, IsNull } from 'typeorm'
import { percentOf } from '../../finance/settlement.js'
import { SettlementService } from '../../finance/settlement.service.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder, type OrderStatus } from '../../ordering/entities/customer-order.entity.js'
import { OrderEvent } from '../../ordering/entities/order-event.entity.js'
import type { DeferredEvent } from '../../ordering/order-lifecycle.hooks.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { DispatchService } from '../dispatch/dispatch.service.js'
import { DeliveryAssignmentRejection } from '../entities/assignment-rejection.entity.js'
import type { AdminOrderDeliveryDto, AssignmentRejectionDto } from '../dto/admin-logistics.dto.js'
import { CourierIncident } from '../entities/courier-incident.entity.js'
import { Courier } from '../entities/courier.entity.js'
import { Delivery } from '../entities/delivery.entity.js'
import {
  CourierAssignedEvent,
  CourierUnassignedEvent,
  DELIVERY_EVENTS,
  DeliveryNeedsCourierEvent,
} from '../events/delivery-events.js'
import { LogisticsErrors } from '../logistics.errors.js'

/** Estados en los que el admin ya no puede cambiar el domiciliario (`AdminArea.assign`). */
const LOCKED_STATUSES: readonly OrderStatus[] = [
  'ON_THE_WAY',
  'DELIVERED',
  'NOT_RECEIVED',
  'CANCELLED',
  'REJECTED',
]

/**
 * Asignar, retirar o reasignar el domiciliario de un pedido (`AdminArea.assign` del frontend).
 * - Solo si el pedido no va EN_CAMINO ni terminó.
 * - D-8 (provisional, conservador): no se asigna un domiciliario fuera de línea, con novedad
 *   abierta, con la cuenta suspendida o de otra ciudad (409). El frontend solo lo advertía
 *   (hallazgo 21).
 * - Recalcula `delivery_commission_pct` con la del nuevo domiciliario (sin domiciliario, la regla
 *   por defecto), como el frontend. Los montos derivados los recalcula la BD.
 * Bloquea la entrega y el domiciliario (`FOR UPDATE`), así que no se cruza con una recogida ni
 * con un cambio de disponibilidad simultáneos.
 */
@Injectable()
export class CourierAssignmentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly settlements: SettlementService,
    private readonly events: EventEmitter2,
    private readonly dispatch: DispatchService,
  ) {}

  async assign(
    orderId: string,
    courierId: string | null,
    actorUserId: string,
    now = new Date(),
  ): Promise<AdminOrderDeliveryDto> {
    const deferred = await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(CustomerOrder, { where: { id: orderId } })
      if (!order) throw OrderingErrors.orderNotFound()
      const delivery = await manager.findOne(Delivery, {
        where: { orderId },
        lock: { mode: 'pessimistic_write' },
      })
      if (!delivery) throw LogisticsErrors.deliveryMissing()
      // Releer el estado después de tener el bloqueo de la entrega.
      const { status } = await manager.findOneByOrFail(CustomerOrder, { id: orderId })
      if (LOCKED_STATUSES.includes(status)) throw LogisticsErrors.assignmentLocked()
      if (delivery.courierId === courierId) return []

      const courier = courierId ? await this.assignableCourier(manager, courierId, delivery) : null
      const pct =
        courier?.serviceCommissionPct ??
        (await this.settlements.defaultDeliveryCommissionPct(delivery.cityId, now))
      if (percentOf(order.deliveryFee, pct) < order.deliveryDiscountAmount) {
        throw LogisticsErrors.commissionBelowDiscount()
      }

      await manager.update(
        Delivery,
        { orderId },
        courier
          ? {
              courierId: courier.id,
              assignmentStatus: 'ASSIGNED',
              assignedAt: now,
              acceptedAt: null,
            }
          : { courierId: null, assignmentStatus: 'UNASSIGNED', assignedAt: null, acceptedAt: null },
      )
      await manager.update(CustomerOrder, { id: orderId }, { deliveryCommissionPct: pct })
      return this.recordChange(
        manager,
        orderId,
        delivery.courierId,
        courier?.id ?? null,
        actorUserId,
      )
    })
    for (const event of deferred) this.events.emit(event.name, event.payload)
    return this.view(orderId)
  }

  /**
   * D-5: el domiciliario asignado rechazó el pedido (ya registrado por quien llama, en la misma
   * transacción y con la entrega bloqueada). Pasa al siguiente candidato con las reglas de la
   * asignación automática (ciudad, conectado, sin novedad, cuenta activa; puntaje de RN-13),
   * excluyendo a todos los que ya rechazaron este pedido y a los cuya comisión no cubre el descuento
   * de domicilio. Sin candidato, queda sin domiciliario y se avisa a los superadmins.
   */
  async reassignAfterRejection(
    manager: EntityManager,
    order: CustomerOrder,
    previousCourierId: string,
    actorUserId: string,
    now = new Date(),
  ): Promise<DeferredEvent[]> {
    const restaurant = await manager.findOneByOrFail(Restaurant, { id: order.restaurantId })
    const rejected = await manager.find(DeliveryAssignmentRejection, {
      select: { id: true, courierId: true },
      where: { orderId: order.id },
    })
    const candidates = await this.dispatch.candidates(restaurant, {
      manager,
      lock: true,
      exclude: [...new Set([previousCourierId, ...rejected.map((row) => row.courierId)])],
    })
    const next = candidates.find(
      (candidate) =>
        percentOf(order.deliveryFee, candidate.serviceCommissionPct) >=
        order.deliveryDiscountAmount,
    )
    const delivery = await manager.findOneByOrFail(Delivery, { orderId: order.id })
    const pct =
      next?.serviceCommissionPct ??
      (await this.settlements.defaultDeliveryCommissionPct(delivery.cityId, now))
    await manager.update(
      Delivery,
      { orderId: order.id },
      next
        ? {
            courierId: next.courierId,
            assignmentStatus: 'ASSIGNED',
            assignedAt: now,
            acceptedAt: null,
          }
        : { courierId: null, assignmentStatus: 'UNASSIGNED', assignedAt: null, acceptedAt: null },
    )
    await manager.update(CustomerOrder, { id: order.id }, { deliveryCommissionPct: pct })

    await manager.insert(OrderEvent, {
      orderId: order.id,
      eventType: 'COURIER_UNASSIGNED',
      actorUserId,
      description: next
        ? 'Domiciliario reasignado automáticamente tras un rechazo'
        : 'Sin domiciliario: rechazó la asignación y no hay otro disponible',
      metadata: { courierId: previousCourierId, reason: 'REJECTED' },
    })
    const deferred: DeferredEvent[] = [
      {
        name: DELIVERY_EVENTS.courierUnassigned,
        payload: new CourierUnassignedEvent(order.id, previousCourierId, 'REJECTED'),
      },
    ]
    if (!next) {
      deferred.push({
        name: DELIVERY_EVENTS.needsCourier,
        payload: new DeliveryNeedsCourierEvent(order.id),
      })
      return deferred
    }
    await manager.insert(OrderEvent, {
      orderId: order.id,
      eventType: 'COURIER_ASSIGNED',
      description: 'Domiciliario asignado automáticamente',
      metadata: { courierId: next.courierId, source: 'AUTO' },
    })
    deferred.push({
      name: DELIVERY_EVENTS.courierAssigned,
      payload: new CourierAssignedEvent(order.id, next.courierId, 'AUTO'),
    })
    return deferred
  }

  private async assignableCourier(
    manager: EntityManager,
    courierId: string,
    delivery: Delivery,
  ): Promise<Courier> {
    const courier = await manager.findOne(Courier, {
      where: { id: courierId },
      lock: { mode: 'pessimistic_write' },
    })
    if (!courier) throw LogisticsErrors.courierNotFound()
    if (courier.cityId !== delivery.cityId) throw LogisticsErrors.courierOtherCity()
    const incident = await manager.exists(CourierIncident, {
      where: { courierId, resolvedAt: IsNull() },
    })
    if (incident) throw LogisticsErrors.courierHasIncident()
    const user = await manager.findOneByOrFail(AppUser, { id: courier.userId })
    if (!courier.available || !user.active) throw LogisticsErrors.courierUnavailable()
    return courier
  }

  private async recordChange(
    manager: EntityManager,
    orderId: string,
    previous: string | null,
    next: string | null,
    actorUserId: string,
  ): Promise<DeferredEvent[]> {
    const deferred: DeferredEvent[] = []
    if (previous) {
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'COURIER_UNASSIGNED',
        actorUserId,
        description: next ? 'Domiciliario reasignado' : 'Asignación retirada',
        metadata: { courierId: previous, reason: 'ADMIN' },
      })
      deferred.push({
        name: DELIVERY_EVENTS.courierUnassigned,
        payload: new CourierUnassignedEvent(orderId, previous, 'ADMIN'),
      })
    }
    if (next) {
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'COURIER_ASSIGNED',
        actorUserId,
        description: 'Domiciliario asignado',
        metadata: { courierId: next, source: 'ADMIN' },
      })
      deferred.push({
        name: DELIVERY_EVENTS.courierAssigned,
        payload: new CourierAssignedEvent(orderId, next, 'ADMIN'),
      })
    }
    return deferred
  }

  async rejections(orderId: string): Promise<AssignmentRejectionDto[]> {
    const manager = this.dataSource.manager
    if (!(await manager.existsBy(CustomerOrder, { id: orderId }))) {
      throw OrderingErrors.orderNotFound()
    }
    const rows = await manager.find(DeliveryAssignmentRejection, {
      where: { orderId },
      relations: { courier: { user: true } },
      order: { rejectedAt: 'ASC', id: 'ASC' },
    })
    return rows.map((row) => ({
      id: row.id,
      courier: { id: row.courierId, name: row.courier?.user?.fullName ?? '' },
      reason: row.reason,
      rejectedAt: row.rejectedAt.toISOString(),
    }))
  }

  private async view(orderId: string): Promise<AdminOrderDeliveryDto> {
    const order = await this.dataSource.getRepository(CustomerOrder).findOneOrFail({
      where: { id: orderId },
      relations: { delivery: { courier: { user: true } } },
    })
    const delivery = order.delivery!
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      assignmentStatus: delivery.assignmentStatus,
      courier: delivery.courier
        ? { id: delivery.courier.id, name: delivery.courier.user!.fullName }
        : null,
      deliveryCommissionPct: order.deliveryCommissionPct,
      deliveryCommission: order.deliveryCommissionAmount.toString(),
      courierNet: order.courierNetAmount.toString(),
    }
  }
}
