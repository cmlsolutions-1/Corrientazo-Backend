import { Injectable } from '@nestjs/common'
import type { EntityManager } from 'typeorm'
import {
  type CreatedOrder,
  type DeferredEvent,
  OrderLifecycleHooks,
  type OrderStatusChange,
} from '../ordering/order-lifecycle.hooks.js'
import { RELEASING_STATUSES } from '../ordering/order-state-machine.js'
import type { OrderStatus } from '../ordering/entities/customer-order.entity.js'
import { OrderPayment } from './entities/order-payment.entity.js'
import { PaymentLedger } from './payment-ledger.service.js'
import { isOrderPaid } from './payment-state.js'
import { PaymentsErrors } from './payments.errors.js'

/** Estados a los que no se llega sin el pago aprobado (D-15). */
const REQUIRE_PAYMENT: readonly OrderStatus[] = ['CONFIRMED', 'PREPARING']

/**
 * Pagos dentro de la transacción del pedido (`OrderLifecycleHooks`):
 * - checkout: `order_payment` FOOD y DELIVERY en PENDING y el cobro único de la compra.
 * - CONFIRMED o PREPARING: solo con la comida y el domicilio aprobados (D-15, 409 si no).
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

  async beforeStatusChange(manager: EntityManager, change: OrderStatusChange): Promise<void> {
    if (!REQUIRE_PAYMENT.includes(change.to)) return
    const payments = await manager.find(OrderPayment, {
      select: { id: true, status: true },
      where: { orderId: change.orderId },
    })
    if (!isOrderPaid(payments)) throw PaymentsErrors.orderNotPaid()
  }

  statusChanged(manager: EntityManager, change: OrderStatusChange): Promise<DeferredEvent[]> {
    if (!RELEASING_STATUSES.includes(change.to)) return Promise.resolve([])
    return this.ledger.orderReleased(manager, change)
  }
}
