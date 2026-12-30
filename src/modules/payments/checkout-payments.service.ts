import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import type { Env } from '../../config/env.schema.js'
import { Checkout } from '../ordering/entities/checkout.entity.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { RELEASING_STATUSES } from '../ordering/order-state-machine.js'
import type { CheckoutPaymentDto } from './dto/payment.dto.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import { PaymentGateway } from './gateway/payment-gateway.js'
import { toCents } from './gateway/wompi-signatures.js'
import { PaymentLedger } from './payment-ledger.service.js'
import {
  effectiveCharge,
  isExpired,
  paymentDeadline,
  type RetryBlock,
  retryBlock,
} from './payment-state.js'
import { PaymentsErrors } from './payments.errors.js'

const RETRY_ERRORS: Record<RetryBlock, () => Error> = {
  ALREADY_PAID: PaymentsErrors.retryAlreadyPaid,
  EXPIRED: PaymentsErrors.retryExpired,
  STILL_PENDING: PaymentsErrors.retryStillPending,
  ORDERS_CLOSED: PaymentsErrors.retryOrdersClosed,
}

export interface RetryOutcome {
  payment: CheckoutPaymentDto
  /** true = la misma Idempotency-Key ya había abierto este intento (no se creó nada). */
  replayed: boolean
}

/**
 * El cobro de una compra, para su cliente: el intento vigente (el aprobado o, si no, el más
 * reciente) y el reintento (D-16). La firma de integridad se recalcula en cada lectura con el monto
 * guardado: nunca con montos del cliente.
 */
@Injectable()
export class CheckoutPaymentsService {
  private readonly pendingTtlMs: number

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly gateway: PaymentGateway,
    private readonly ledger: PaymentLedger,
    config: ConfigService<Env, true>,
  ) {
    this.pendingTtlMs = config.get('PAYMENT_PENDING_TTL', { infer: true })
  }

  /** null = la compra no tiene cobro por pasarela. */
  async forCheckout(checkoutId: string, now = new Date()): Promise<CheckoutPaymentDto | null> {
    const manager = this.dataSource.manager
    const charges = await this.ledger.charges(manager, checkoutId)
    const charge = effectiveCharge(charges)
    if (!charge) return null
    const checkout = await manager.findOneOrFail(Checkout, {
      select: { id: true, createdAt: true },
      where: { id: checkoutId },
    })
    const deadline = paymentDeadline(checkout.createdAt, this.pendingTtlMs)
    const block = retryBlock({
      charges,
      deadline,
      now,
      anyOrderClosed: await this.anyOrderClosed(manager, checkoutId),
    })
    const payable = charge.status === 'PENDING' && !isExpired(charge) && now < deadline
    return {
      transactionId: charge.id,
      status: charge.status,
      expired: isExpired(charge) || (charge.status !== 'APPROVED' && now >= deadline),
      amount: charge.amount.toString(),
      currency: charge.currency,
      gateway: charge.gateway,
      expiresAt: deadline.toISOString(),
      attempts: charges.length,
      retryAllowed: block === null,
      session: payable
        ? this.gateway.prepareCharge({
            reference: charge.id,
            amountInCents: toCents(charge.amount),
            currency: charge.currency,
          })
        : null,
    }
  }

  /**
   * Otro intento de pago de una compra rechazada (D-16): una referencia nueva (otra
   * `payment_transaction` CHARGE) por el mismo monto, sin tocar los pedidos. La misma
   * Idempotency-Key devuelve el mismo intento. La compra se bloquea, así que dos reintentos
   * simultáneos se serializan y el segundo ve el intento PENDING del primero (409).
   */
  async retry(
    userId: string,
    checkoutId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<RetryOutcome> {
    const replayed = await this.dataSource.transaction(async (manager) => {
      const checkout = await this.ledger.lockCheckout(manager, checkoutId)
      if (!checkout || checkout.userId !== userId) throw PaymentsErrors.checkoutNotFound()
      const existing = await manager.findOne(PaymentTransaction, {
        select: { id: true, checkoutId: true, transactionType: true },
        where: { idempotencyKey },
      })
      if (existing) {
        if (existing.checkoutId !== checkoutId || existing.transactionType !== 'CHARGE') {
          throw PaymentsErrors.idempotencyKeyReused()
        }
        return true
      }
      const charges = await this.ledger.charges(manager, checkoutId, true)
      if (!charges.length) throw PaymentsErrors.chargeNotFound()
      // Bloquear los pedidos: un rechazo simultáneo termina antes (y bloquea el reintento) o después
      // (y su reembolso sale de este cobro, que lo incluye).
      await manager.query(
        'SELECT id FROM customer_order WHERE checkout_id = $1 ORDER BY id FOR NO KEY UPDATE',
        [checkoutId],
      )
      const block = retryBlock({
        charges,
        deadline: paymentDeadline(checkout.createdAt, this.pendingTtlMs),
        now,
        anyOrderClosed: await this.anyOrderClosed(manager, checkoutId),
      })
      if (block) throw RETRY_ERRORS[block]()
      await this.ledger.openRetry(manager, checkoutId, idempotencyKey, userId)
      return false
    })
    return { payment: (await this.forCheckout(checkoutId, now))!, replayed }
  }

  /**
   * Dentro de la transacción de la expiración (D-12): bloquea la compra y anula sus intentos
   * PENDING. 'PAID' = algún intento está aprobado y no se debe cancelar nada; 'MISSING' = la compra
   * no existe.
   */
  async expireWithin(
    manager: EntityManager,
    checkoutId: string,
  ): Promise<'PAID' | 'EXPIRED' | 'MISSING'> {
    if (!(await this.ledger.lockCheckout(manager, checkoutId))) return 'MISSING'
    return this.ledger.expireCharges(manager, checkoutId)
  }

  private anyOrderClosed(manager: EntityManager, checkoutId: string): Promise<boolean> {
    return manager
      .createQueryBuilder(CustomerOrder, 'o')
      .where('o.checkout_id = :checkoutId', { checkoutId })
      .andWhere('o.status IN (:...released)', { released: [...RELEASING_STATUSES] })
      .getExists()
  }
}
