import { randomUUID } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { type EntityManager, In, Not } from 'typeorm'
import { Checkout } from '../ordering/entities/checkout.entity.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { OrderEvent } from '../ordering/entities/order-event.entity.js'
import type { DeferredEvent, OrderStatusChange } from '../ordering/order-lifecycle.hooks.js'
import { RELEASING_STATUSES } from '../ordering/order-state-machine.js'
import { OrderPayment, PAYMENT_CONCEPTS } from './entities/order-payment.entity.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import {
  CheckoutPaymentApprovedEvent,
  PAYMENT_EVENTS,
  type PaymentSource,
  RefundRequestedEvent,
} from './events/payment-events.js'
import { PaymentGateway } from './gateway/payment-gateway.js'
import {
  APPROVABLE_PAYMENT_STATUSES,
  conceptAmount,
  DUPLICATE_CHARGE_DETAIL,
  EXPIRED_DETAIL,
} from './payment-state.js'

const CURRENCY = 'COP'
const REFUND_PENDING_DETAIL =
  'Pedido rechazado o cancelado con pago aprobado: reembolso pendiente de ejecutar'

/**
 * Movimientos de dinero dentro de la transacción de quien llama (checkout, transición del pedido,
 * webhook o recaudo manual). Nunca abre transacciones propias ni recibe montos del cliente: todo se
 * deriva de los pedidos.
 *
 * Concurrencia: aprobar y liberar un pedido bloquean primero las filas `order_payment` (FOR UPDATE)
 * y solo después leen el estado del pedido, así que un pago y una cancelación simultáneos se
 * serializan y el segundo ve lo que hizo el primero (el reembolso se crea una sola vez).
 *
 * Lo que mira o cambia los intentos de cobro de una compra (webhook, recaudo manual, reintento y
 * expiración) bloquea antes la fila del checkout (`lockCheckout`). Orden de bloqueo en todos:
 * checkout → cobros → pedidos → `order_payment`; así no se cruzan.
 */
@Injectable()
export class PaymentLedger {
  constructor(private readonly gateway: PaymentGateway) {}

  /**
   * Checkout: FOOD y DELIVERY en PENDING por pedido y, si el medio de pago es de pasarela, un solo
   * CHARGE por la compra (D-9: el domicilio va en el mismo cobro) por la suma de los totales.
   */
  async openForOrders(manager: EntityManager, orderIds: readonly string[]): Promise<void> {
    if (!orderIds.length) return
    const orders = await manager.find(CustomerOrder, { where: { id: In([...orderIds]) } })
    await manager.insert(
      OrderPayment,
      orders.flatMap((order) =>
        PAYMENT_CONCEPTS.map((concept) => ({ orderId: order.id, concept })),
      ),
    )
    const checkout = await manager.findOneOrFail(Checkout, {
      where: { id: orders[0].checkoutId },
      relations: { paymentMethod: true },
    })
    if (checkout.paymentMethod?.channel !== 'GATEWAY') return
    const amount = orders.reduce((sum, order) => sum + order.totalAmount, 0n)
    if (amount <= 0n) return
    await manager.insert(PaymentTransaction, {
      checkoutId: checkout.id,
      transactionType: 'CHARGE',
      gateway: this.gateway.name,
      idempotencyKey: randomUUID(),
      amount,
      currency: CURRENCY,
    })
  }

  /**
   * Bloquea la compra (`FOR NO KEY UPDATE`: no choca con las FK que la referencian, como el
   * reembolso que inserta una cancelación). Devuelve su dueño y su fecha, o null si no existe.
   */
  async lockCheckout(
    manager: EntityManager,
    checkoutId: string,
  ): Promise<{ userId: string; createdAt: Date } | null> {
    const rows = await manager.query<Array<{ user_id: string; created_at: Date }>>(
      'SELECT user_id, created_at FROM checkout WHERE id = $1 FOR NO KEY UPDATE',
      [checkoutId],
    )
    return rows.length ? { userId: rows[0].user_id, createdAt: rows[0].created_at } : null
  }

  /** Los intentos de cobro de la compra, del más viejo al más reciente. */
  charges(manager: EntityManager, checkoutId: string, lock = false): Promise<PaymentTransaction[]> {
    return manager.find(PaymentTransaction, {
      where: { checkoutId, transactionType: 'CHARGE' },
      order: { createdAt: 'ASC', id: 'ASC' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    })
  }

  /**
   * Plazo vencido (D-12): anula los intentos PENDING de la compra con `EXPIRED_DETAIL`. El
   * llamador ya bloqueó la compra. Devuelve 'PAID' si algún intento está aprobado (no se toca
   * nada: el dinero manda) o 'EXPIRED'.
   */
  async expireCharges(manager: EntityManager, checkoutId: string): Promise<'PAID' | 'EXPIRED'> {
    const charges = await this.charges(manager, checkoutId, true)
    if (charges.some((charge) => charge.status === 'APPROVED')) return 'PAID'
    await manager
      .createQueryBuilder()
      .update(PaymentTransaction)
      .set({ status: 'VOIDED', statusDetail: EXPIRED_DETAIL })
      .where(`checkout_id = :checkoutId AND transaction_type = 'CHARGE' AND status = 'PENDING'`, {
        checkoutId,
      })
      .execute()
    return 'EXPIRED'
  }

  /** Nuevo intento de cobro (D-16) por el mismo monto: la suma de los totales de la compra. */
  async openRetry(
    manager: EntityManager,
    checkoutId: string,
    idempotencyKey: string,
    actorUserId: string,
  ): Promise<string> {
    const orders = await manager.find(CustomerOrder, {
      where: { checkoutId },
      order: { id: 'ASC' },
    })
    const amount = orders.reduce((sum, order) => sum + order.totalAmount, 0n)
    const id = randomUUID()
    await manager.insert(PaymentTransaction, {
      id,
      checkoutId,
      transactionType: 'CHARGE',
      gateway: this.gateway.name,
      idempotencyKey,
      amount,
      currency: CURRENCY,
    })
    for (const order of orders) {
      await manager.insert(OrderEvent, {
        orderId: order.id,
        eventType: 'PAYMENT_STATUS_CHANGED',
        actorUserId,
        description: 'Nuevo intento de pago',
        metadata: { status: 'PENDING', transactionId: id },
      })
    }
    return id
  }

  /**
   * El cobro de la compra quedó aprobado (el llamador ya actualizó la transacción y bloqueó la
   * compra): aprueba los conceptos de todos sus pedidos. Si alguno ya estaba rechazado o cancelado,
   * el dinero igual llegó: queda aprobado y con un reembolso pendiente (D-13). Si otro intento de la
   * misma compra ya estaba aprobado, este es un cobro duplicado: se reembolsa entero (D-16).
   */
  async approveCharge(
    manager: EntityManager,
    charge: PaymentTransaction,
    actorUserId: string | null,
    source: PaymentSource,
  ): Promise<DeferredEvent[]> {
    const duplicate = await manager.exists(PaymentTransaction, {
      where: {
        checkoutId: charge.checkoutId,
        transactionType: 'CHARGE',
        status: 'APPROVED',
        id: Not(charge.id),
      },
    })
    if (duplicate) return [await this.refundDuplicate(manager, charge)]

    const payments = await manager
      .createQueryBuilder(OrderPayment, 'op')
      .innerJoin(CustomerOrder, 'o', 'o.id = op.order_id')
      .where('o.checkout_id = :checkoutId', { checkoutId: charge.checkoutId })
      .orderBy('op.id')
      .setLock('pessimistic_write', undefined, ['op'])
      .getMany()
    const orders = await manager.find(CustomerOrder, {
      where: { checkoutId: charge.checkoutId },
      order: { id: 'ASC' },
    })
    const toApprove = payments.filter((p) => APPROVABLE_PAYMENT_STATUSES.includes(p.status))
    if (toApprove.length) {
      await manager.update(
        OrderPayment,
        { id: In(toApprove.map((p) => p.id)) },
        { status: 'APPROVED', statusChangedAt: new Date(), statusChangedByUserId: actorUserId },
      )
    }

    const deferred: DeferredEvent[] = []
    for (const order of orders) {
      const changed = toApprove.filter((p) => p.orderId === order.id)
      if (changed.length) {
        await manager.insert(OrderEvent, {
          orderId: order.id,
          eventType: 'PAYMENT_STATUS_CHANGED',
          actorUserId,
          description:
            source === 'MANUAL'
              ? 'Pago aprobado: recaudo corroborado por Corrientazo'
              : 'Pago aprobado por la pasarela',
          metadata: {
            status: 'APPROVED',
            concepts: changed.map((p) => p.concept),
            transactionId: charge.id,
            source,
          },
        })
      }
      if (RELEASING_STATUSES.includes(order.status)) {
        const approved = payments.filter(
          (p) => p.orderId === order.id && (p.status === 'APPROVED' || changed.includes(p)),
        )
        const refund = await this.requestRefund(manager, order, charge.gateway, approved)
        if (refund) deferred.push(refund)
      }
    }
    const approvedOrders = orders
      .filter((order) => toApprove.some((p) => p.orderId === order.id))
      .map((order) => ({ orderId: order.id, released: RELEASING_STATUSES.includes(order.status) }))
    deferred.push({
      name: PAYMENT_EVENTS.checkoutApproved,
      payload: new CheckoutPaymentApprovedEvent(
        charge.checkoutId,
        charge.id,
        source,
        approvedOrders,
      ),
    })
    return deferred
  }

  /** Reembolso del cobro entero, sin pedido (`order_id` NULL): el dinero de un intento de más. */
  private async refundDuplicate(
    manager: EntityManager,
    charge: PaymentTransaction,
  ): Promise<DeferredEvent> {
    const refundId = randomUUID()
    await manager.insert(PaymentTransaction, {
      id: refundId,
      checkoutId: charge.checkoutId,
      orderId: null,
      transactionType: 'REFUND',
      gateway: charge.gateway,
      idempotencyKey: randomUUID(),
      amount: charge.amount,
      currency: charge.currency,
      statusDetail: DUPLICATE_CHARGE_DETAIL,
    })
    return {
      name: PAYMENT_EVENTS.refundRequested,
      payload: new RefundRequestedEvent(refundId, null, charge.checkoutId),
    }
  }

  /**
   * Pedido rechazado o cancelado: si ya estaba pagado, reembolso pendiente (el admin lo ejecuta y
   * lo registra; no se llama a la API de reembolsos). Si no, los conceptos pendientes pasan a
   * REJECTED: no se cobrarán (D-14, no hay estado CANCELLED en `order_payment`).
   */
  async orderReleased(manager: EntityManager, change: OrderStatusChange): Promise<DeferredEvent[]> {
    const payments = await manager.find(OrderPayment, {
      where: { orderId: change.orderId },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    })
    if (!payments.length) return []
    const deferred: DeferredEvent[] = []
    const approved = payments.filter((p) => p.status === 'APPROVED')
    if (approved.length) {
      const order = await manager.findOneByOrFail(CustomerOrder, { id: change.orderId })
      const charge = await manager.findOne(PaymentTransaction, {
        where: { checkoutId: order.checkoutId, transactionType: 'CHARGE' },
      })
      const refund = await this.requestRefund(
        manager,
        order,
        charge?.gateway ?? this.gateway.name,
        approved,
      )
      if (refund) deferred.push(refund)
    }
    const pending = payments.filter((p) => p.status === 'PENDING')
    if (pending.length) {
      await manager.update(
        OrderPayment,
        { id: In(pending.map((p) => p.id)) },
        {
          status: 'REJECTED',
          statusChangedAt: new Date(),
          statusChangedByUserId: change.actorUserId,
        },
      )
      await manager.insert(OrderEvent, {
        orderId: change.orderId,
        eventType: 'PAYMENT_STATUS_CHANGED',
        actorUserId: change.actorUserId,
        description: 'Cobro anulado: el pedido se cerró antes del pago',
        metadata: { status: 'REJECTED', concepts: pending.map((p) => p.concept) },
      })
    }
    return deferred
  }

  /** Un REFUND pendiente por pedido, por lo que se aprobó de él. Idempotente. */
  private async requestRefund(
    manager: EntityManager,
    order: CustomerOrder,
    gateway: string,
    approved: readonly OrderPayment[],
  ): Promise<DeferredEvent | null> {
    const exists = await manager.exists(PaymentTransaction, {
      where: { orderId: order.id, transactionType: 'REFUND' },
    })
    if (exists) return null
    const amount = approved.reduce((sum, p) => sum + conceptAmount(order, p.concept), 0n)
    if (amount <= 0n) return null
    const refundId = randomUUID()
    await manager.insert(PaymentTransaction, {
      id: refundId,
      checkoutId: order.checkoutId,
      orderId: order.id,
      transactionType: 'REFUND',
      gateway,
      idempotencyKey: randomUUID(),
      amount,
      currency: CURRENCY,
      statusDetail: REFUND_PENDING_DETAIL,
    })
    return {
      name: PAYMENT_EVENTS.refundRequested,
      payload: new RefundRequestedEvent(refundId, order.id, order.checkoutId),
    }
  }

  /**
   * Serializa el registro de referencias de la pasarela: el índice único de schema.sql distingue
   * mayúsculas y la regla del recaudo (inconsistencia 46) no. Bloqueo de la transacción en curso.
   */
  async lockReferences(manager: EntityManager): Promise<void> {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtext('payment_transaction.gateway_reference'))`,
    )
  }

  /** ¿Otra transacción de la pasarela ya usa esa referencia (sin distinguir mayúsculas)? */
  referenceTaken(
    manager: EntityManager,
    gateway: string,
    reference: string,
    exceptId: string,
  ): Promise<boolean> {
    return manager
      .createQueryBuilder(PaymentTransaction, 't')
      .where('t.gateway = :gateway', { gateway })
      .andWhere('lower(t.gateway_reference) = lower(:reference)', { reference })
      .andWhere('t.id <> :exceptId', { exceptId })
      .getExists()
  }
}
