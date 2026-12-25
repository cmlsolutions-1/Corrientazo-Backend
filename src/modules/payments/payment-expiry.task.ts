import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { Env } from '../../config/env.schema.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import { EXPIRED_DETAIL } from './payment-state.js'

/**
 * Expira los cobros (CHARGE) que siguen PENDING después de `PAYMENT_PENDING_TTL`: pasan a VOIDED
 * con `EXPIRED_DETAIL`. Solo se marca la transacción: los pedidos, el inventario y los
 * `order_payment` no se tocan y el admin los ve en las compras por corroborar (D-12). Si después
 * llega un APPROVED de la pasarela, se acepta (D-13).
 *
 * Segura con varias instancias: es un solo `UPDATE … WHERE status = 'PENDING'`; si un webhook
 * bloqueó la fila, PostgreSQL reevalúa la condición y la fila ya no cumple.
 */
@Injectable()
export class PaymentExpiryTask {
  private readonly logger = new Logger('PaymentExpiry')
  private readonly ttlMs: number

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    config: ConfigService<Env, true>,
  ) {
    this.ttlMs = config.get('PAYMENT_PENDING_TTL', { infer: true })
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'payment-expiry' })
  async run(): Promise<void> {
    try {
      await this.expire()
    } catch (error) {
      this.logger.error({ msg: 'No se pudieron expirar los cobros pendientes', err: error })
    }
  }

  async expire(now = new Date()): Promise<number> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(PaymentTransaction)
      .set({ status: 'VOIDED', statusDetail: EXPIRED_DETAIL })
      .where(`transaction_type = 'CHARGE' AND status = 'PENDING' AND created_at < :cutoff`, {
        cutoff: new Date(now.getTime() - this.ttlMs),
      })
      .execute()
    const expired = result.affected ?? 0
    if (expired) this.logger.log({ msg: 'Cobros pendientes expirados', count: expired })
    return expired
  }
}
