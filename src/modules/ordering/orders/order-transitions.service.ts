import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import type { AuthenticatedUser } from '../../../common/auth/auth.decorators.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { CustomerOrder, type OrderStatus } from '../entities/customer-order.entity.js'
import { OrderEvent } from '../entities/order-event.entity.js'
import { ORDER_EVENTS, OrderStatusChangedEvent } from '../events/order-events.js'
import { OrderLifecycleHooks } from '../order-lifecycle.hooks.js'
import { canTransition, RELEASING_STATUSES, STATUS_LABEL } from '../order-state-machine.js'
import { OrderingErrors } from '../ordering.errors.js'

/** A qué pedidos tiene acceso quien pide la transición (un pedido ajeno responde 404). */
export type OrderScope = { customerId: string } | { restaurantId: string }

/**
 * Aplica una transición de `OrderStateMachine` en una transacción:
 * 1. valida la transición para el rol;
 * 2. cambia el estado con bloqueo optimista (`WHERE status = :de AND version = :v`): de dos
 *    peticiones simultáneas, solo una cambia el pedido y la otra recibe 409;
 * 3. registra el evento STATUS_CHANGED;
 * 4. con REJECTED o CANCELLED (D-6): devuelve el inventario una sola vez (`stock_released_at`) y
 *    libera la entrega (punto de extensión de la Fase 6).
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
    const { order, from } = await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(CustomerOrder, { where: { id: orderId, ...scope } })
      if (!order) throw OrderingErrors.orderNotFound()
      if (!canTransition(order.status, to, actor.role)) {
        throw OrderingErrors.invalidTransition(transitionMessage(order.status, to, actor.role))
      }
      await this.changeStatus(manager, order, to)
      await manager.insert(OrderEvent, {
        orderId: order.id,
        eventType: 'STATUS_CHANGED',
        fromStatus: order.status,
        toStatus: to,
        actorUserId: actor.id,
        description: `Estado: ${STATUS_LABEL[to]}`,
      })
      if (RELEASING_STATUSES.includes(to)) {
        await releaseStock(manager, order.id)
        await this.hooks.orderReleased(manager, { orderId: order.id, status: to })
      }
      return { order, from: order.status }
    })

    this.events.emit(
      ORDER_EVENTS.statusChanged,
      new OrderStatusChangedEvent(
        order.id,
        order.orderNumber,
        order.customerId,
        order.restaurantId,
        from,
        to,
        actor.id,
        actor.role,
      ),
    )
  }

  private async changeStatus(
    manager: EntityManager,
    order: CustomerOrder,
    to: OrderStatus,
  ): Promise<void> {
    const releasing = RELEASING_STATUSES.includes(to)
    const result = await manager
      .createQueryBuilder()
      .update(CustomerOrder)
      .set({
        status: to,
        version: () => 'version + 1',
        ...(releasing ? { stockReleasedAt: () => 'now()' } : {}),
      })
      .where('id = :id AND status = :from AND version = :version', {
        id: order.id,
        from: order.status,
        version: order.version,
      })
      .execute()
    if (result.affected !== 1) throw OrderingErrors.concurrentUpdate()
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
