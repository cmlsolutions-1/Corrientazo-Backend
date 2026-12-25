import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { Env } from '../../config/env.schema.js'
import type { CheckoutPaymentDto } from './dto/payment.dto.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import { PaymentGateway } from './gateway/payment-gateway.js'
import { toCents } from './gateway/wompi-signatures.js'
import { isExpired } from './payment-state.js'

/**
 * El cobro de una compra, para su cliente (respuesta del checkout). La firma de integridad se
 * recalcula en cada lectura con el monto guardado: nunca con montos del cliente.
 */
@Injectable()
export class CheckoutPaymentsService {
  private readonly pendingTtlMs: number

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly gateway: PaymentGateway,
    config: ConfigService<Env, true>,
  ) {
    this.pendingTtlMs = config.get('PAYMENT_PENDING_TTL', { infer: true })
  }

  /** null = la compra no tiene cobro por pasarela. */
  async forCheckout(checkoutId: string): Promise<CheckoutPaymentDto | null> {
    const charge = await this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { checkoutId, transactionType: 'CHARGE' },
    })
    if (!charge) return null
    return {
      transactionId: charge.id,
      status: charge.status,
      expired: isExpired(charge),
      amount: charge.amount.toString(),
      currency: charge.currency,
      gateway: charge.gateway,
      expiresAt: new Date(charge.createdAt.getTime() + this.pendingTtlMs).toISOString(),
      session:
        charge.status === 'PENDING'
          ? this.gateway.prepareCharge({
              reference: charge.id,
              amountInCents: toCents(charge.amount),
              currency: charge.currency,
            })
          : null,
    }
  }
}
