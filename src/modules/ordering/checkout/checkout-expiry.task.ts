import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, In } from 'typeorm'
import type { Env } from '../../../config/env.schema.js'
import { CheckoutPaymentsService } from '../../payments/checkout-payments.service.js'
import { CustomerOrder } from '../entities/customer-order.entity.js'
import {
  type AppliedTransition,
  OrderTransitionsService,
} from '../orders/order-transitions.service.js'

/** Compras por revisar en cada pasada (las más viejas primero). */
const BATCH = 100

/**
 * D-12: una compra sin pago aprobado `PAYMENT_PENDING_TTL` después de creada se cierra. Sus
 * intentos PENDING pasan a VOIDED (`EXPIRED_DETAIL`) y sus pedidos PENDING se cancelan por el
 * sistema, lo que devuelve el inventario una sola vez (`stock_released_at`), libera la entrega y
 * anula los conceptos del cobro. Un rechazo de la pasarela no cancela nada antes del plazo: deja
 * reintentar (D-16).
 *
 * Idempotente y segura con varias instancias: cada compra va en su transacción y se bloquea
 * (`FOR NO KEY UPDATE`), igual que el webhook, el recaudo manual y el reintento; los pedidos se
 * bloquean y se releen antes de cancelarlos. Si el dinero llega después, se acepta y deja un
 * reembolso pendiente (D-13).
 */
@Injectable()
export class CheckoutExpiryTask {
  private readonly logger = new Logger('CheckoutExpiry')
  private readonly ttlMs: number

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly payments: CheckoutPaymentsService,
    private readonly transitions: OrderTransitionsService,
    config: ConfigService<Env, true>,
  ) {
    this.ttlMs = config.get('PAYMENT_PENDING_TTL', { infer: true })
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'checkout-expiry' })
  async run(): Promise<void> {
    try {
      await this.expire()
    } catch (error) {
      this.logger.error({ msg: 'No se pudieron expirar las compras sin pago', err: error })
    }
  }

  /** Devuelve cuántas compras cerró en esta pasada. */
  async expire(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.ttlMs)
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT c.id FROM checkout c
       WHERE c.created_at < $1
         AND EXISTS (SELECT 1 FROM payment_transaction t
                     WHERE t.checkout_id = c.id AND t.transaction_type = 'CHARGE')
         AND NOT EXISTS (SELECT 1 FROM payment_transaction t
                         WHERE t.checkout_id = c.id AND t.transaction_type = 'CHARGE'
                           AND t.status = 'APPROVED')
         AND (EXISTS (SELECT 1 FROM payment_transaction t
                      WHERE t.checkout_id = c.id AND t.transaction_type = 'CHARGE'
                        AND t.status = 'PENDING')
              OR EXISTS (SELECT 1 FROM customer_order o
                         WHERE o.checkout_id = c.id AND o.status = 'PENDING'))
       ORDER BY c.created_at, c.id
       LIMIT ${BATCH}`,
      [cutoff],
    )
    let expired = 0
    for (const { id } of rows) {
      try {
        if (await this.expireCheckout(id)) expired += 1
      } catch (error) {
        // Un conflicto con una transición simultánea se reintenta en la siguiente pasada.
        this.logger.warn({ msg: 'No se pudo expirar la compra', checkoutId: id, err: error })
      }
    }
    if (expired) this.logger.log({ msg: 'Compras sin pago expiradas', count: expired })
    return expired
  }

  private async expireCheckout(checkoutId: string): Promise<boolean> {
    const applied = await this.dataSource.transaction(async (manager) => {
      const outcome = await this.payments.expireWithin(manager, checkoutId)
      if (outcome !== 'EXPIRED') return null
      const pending = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM customer_order WHERE checkout_id = $1 AND status = 'PENDING'
         ORDER BY id FOR NO KEY UPDATE`,
        [checkoutId],
      )
      const results: AppliedTransition[] = []
      for (const { id } of pending) {
        const order = await manager.findOneByOrFail(CustomerOrder, { id })
        results.push(await this.transitions.cancelForExpiredPayment(manager, order))
      }
      const stuck = await manager.count(CustomerOrder, {
        where: { checkoutId, status: In(['CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY']) },
      })
      if (stuck) {
        // Pedidos ya confirmados sin pago (anteriores a D-15): no se cancelan solos; los ve el admin.
        this.logger.warn({ msg: 'Compra vencida con pedidos en curso sin pago', checkoutId })
      }
      return results
    })
    if (!applied) return false
    for (const result of applied) this.transitions.emit(result)
    return true
  }
}
