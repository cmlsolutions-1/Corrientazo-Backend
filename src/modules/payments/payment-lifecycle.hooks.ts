import { Injectable } from '@nestjs/common'
import type { EntityManager } from 'typeorm'
import {
  type CreatedOrder,
  type DeferredEvent,
  OrderLifecycleHooks,
  type OrderStatusChange,
} from '../ordering/order-lifecycle.hooks.js'
import { RELEASING_STATUSES } from '../ordering/order-state-machine.js'
import { PaymentLedger } from './payment-ledger.service.js'

/**
 * Pagos dentro de la transacción del pedido (`OrderLifecycleHooks`):
 * - checkout: `order_payment` FOOD y DELIVERY en PENDING y el cobro único de la compra.
 * - REJECTED o CANCELLED: reembolso pendiente si ya estaba pagado; si no, el cobro del pedido se
 *   anula (REJECTED).
 */
@Injectable()
export class PaymentLifecycleHooks extends OrderLifecycleHooks {
  constructor(private readonly ledger: PaymentLedger) {
    super()
  }

  async ordersCreated(
    manager: EntityManager,
    orders: readonly CreatedOrder[],
  ): Promise<DeferredEvent[]> {
    await this.ledger.openForOrders(
      manager,
      orders.map((order) => order.orderId),
    )
    return []
  }

  statusChanged(manager: EntityManager, change: OrderStatusChange): Promise<DeferredEvent[]> {
    if (!RELEASING_STATUSES.includes(change.to)) return Promise.resolve([])
    return this.ledger.orderReleased(manager, change)
  }
}
