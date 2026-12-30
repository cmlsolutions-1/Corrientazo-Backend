import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import type { AuthenticatedUser } from '../../../common/auth/auth.decorators.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { CustomerOrder, type OrderStatus } from '../entities/customer-order.entity.js'
import { type ActorRole, ORDER_EVENTS, OrderStatusChangedEvent } from '../events/order-events.js'
import {
  type DeferredEvent,
  OrderLifecycleHooks,
  type SystemReason,
} from '../order-lifecycle.hooks.js'
import { canTransition, RELEASING_STATUSES, STATUS_LABEL } from '../order-state-machine.js'
import { OrderingErrors } from '../ordering.errors.js'
import { applyStatusChange } from './order-status-change.js'

/** Una transición aplicada: lo que hay que emitir después del commit. */
export interface AppliedTransition {
  statusChanged: OrderStatusChangedEvent
  deferred: DeferredEvent[]
}

const PAYMENT_EXPIRED_DESCRIPTION = 'Estado: Cancelado (el pago no se aprobó a tiempo)'

/** A qué pedidos tiene acceso quien pide la transición (un pedido ajeno responde 404). */
export type OrderScope = { customerId: string } | { restaurantId: string }

/**
 * Aplica una transición de `OrderStateMachine` en una transacción:
 * 1. valida la transición para el rol y las reglas de otros módulos
 *    (`OrderLifecycleHooks.beforeStatusChange`; D-15: sin pago aprobado no se confirma);
 * 2. cambia el estado con bloqueo optimista y registra STATUS_CHANGED (`applyStatusChange`);
 * 3. con REJECTED o CANCELLED (D-6): devuelve el inventario una sola vez (`stock_released_at`);
 * 4. avisa a `OrderLifecycleHooks.statusChanged` (logística: QR de recogida en READY y liberar la
 *    entrega al rechazar o cancelar).
 * Después del commit emite `order.status-changed`.
 */
@Injectable()
export class OrderTransitionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hooks: OrderLifecycleHooks,
    private readonly events: EventEmitter2,
  ) {}

  async transition(
    orderId: string,
    to: OrderStatus,
    actor: Pick<AuthenticatedUser, 'id' | 'role'>,
    scope: OrderScope,
  ): Promise<void> {
    const applied = await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(CustomerOrder, { where: { id: orderId, ...scope } })
      if (!order) throw OrderingErrors.orderNotFound()
      if (!canTransition(order.status, to, actor.role)) {
        throw OrderingErrors.invalidTransition(transitionMessage(order.status, to, actor.role))
      }
      return this.apply(manager, order, to, actor)
    })
    this.emit(applied)
  }

  /**
   * Cancelación del sistema por pago vencido (D-12), dentro de la transacción de quien llama (que
   * ya bloqueó el pedido): mismo camino que una cancelación del cliente (inventario una sola vez,
   * entrega liberada, cobro anulado), con actor NULL en la historia.
   */
  cancelForExpiredPayment(
    manager: EntityManager,
    order: CustomerOrder,
  ): Promise<AppliedTransition> {
    return this.apply(manager, order, 'CANCELLED', { id: null, role: 'SYSTEM' }, 'PAYMENT_EXPIRED')
  }

  emit(applied: AppliedTransition): void {
    this.events.emit(ORDER_EVENTS.statusChanged, applied.statusChanged)
    for (const event of applied.deferred) this.events.emit(event.name, event.payload)
  }

  private async apply(
    manager: EntityManager,
    order: CustomerOrder,
    to: OrderStatus,
    actor: { id: string | null; role: ActorRole },
    reason?: SystemReason,
  ): Promise<AppliedTransition> {
    const change = { orderId: order.id, from: order.status, to, actorUserId: actor.id, reason }
    await this.hooks.beforeStatusChange(manager, change)
    const description = reason === 'PAYMENT_EXPIRED' ? PAYMENT_EXPIRED_DESCRIPTION : undefined
    await applyStatusChange(manager, order, to, actor.id, {}, description)
    if (RELEASING_STATUSES.includes(to)) await releaseStock(manager, order.id)
    const deferred = await this.hooks.statusChanged(manager, change)
    return {
      statusChanged: new OrderStatusChangedEvent(
        order.id,
        order.orderNumber,
        order.customerId,
        order.restaurantId,
        order.status,
        to,
        actor.id,
        actor.role,
        reason,
      ),
      deferred,
    }
  }
}

/**
 * Devuelve el inventario de los productos del pedido (`transitionOrder` del frontend). Solo lo
 * llama la transición que acaba de fijar `stock_released_at`, que pasa una sola vez por pedido.
 * Un producto a la vez y en orden de id, igual que el checkout, para no crear bloqueos cruzados.
 */
async function releaseStock(manager: EntityManager, orderId: string): Promise<void> {
  const rows = await manager.query<Array<{ product_id: string; quantity: string }>>(
    `SELECT product_id, sum(quantity) AS quantity FROM order_item
     WHERE order_id = $1 AND item_type = 'PRODUCT'
     GROUP BY product_id ORDER BY product_id`,
    [orderId],
  )
  for (const row of rows) {
    await manager
      .createQueryBuilder()
      .update(Product)
      .set({ stock: () => 'stock + :quantity' })
      .where('id = :productId', { productId: row.product_id, quantity: Number(row.quantity) })
      .execute()
  }
}

function transitionMessage(from: OrderStatus, to: OrderStatus, role: string): string {
  if (role === 'CUSTOMER' && to === 'CANCELLED') {
    return 'Solo puedes cancelar un pedido que el restaurante aún no ha aceptado.'
  }
  return `No puedes pasar el pedido de "${STATUS_LABEL[from]}" a "${STATUS_LABEL[to]}".`
}
