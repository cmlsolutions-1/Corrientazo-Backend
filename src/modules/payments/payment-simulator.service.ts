import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { AuthenticatedUser } from '../../common/auth/auth.decorators.js'
import type { SimulatedPaymentDto, SimulatedStatus } from './dto/payment.dto.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import { FakePaymentGateway } from './gateway/fake.gateway.js'
import { PaymentGateway } from './gateway/payment-gateway.js'
import { PaymentsErrors } from './payments.errors.js'
import { PaymentWebhookService } from './webhooks/payment-webhook.service.js'

/**
 * Solo con PAYMENT_GATEWAY=fake: simula que el cliente pagó (o que la pasarela rechazó) y hace
 * entrar el evento firmado por el mismo camino que el webhook real, firma incluida.
 */
@Injectable()
export class PaymentSimulatorService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly gateway: PaymentGateway,
    private readonly webhooks: PaymentWebhookService,
  ) {}

  async simulate(
    user: AuthenticatedUser,
    checkoutId: string,
    status: SimulatedStatus,
  ): Promise<SimulatedPaymentDto> {
    if (!(this.gateway instanceof FakePaymentGateway)) throw PaymentsErrors.simulatorDisabled()
    const charge = await this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { checkoutId, transactionType: 'CHARGE' },
      relations: { checkout: true },
    })
    // Un cliente solo simula sus compras; otra compra es 404 (no se revela que existe).
    if (!charge || (user.role === 'CUSTOMER' && charge.checkout?.userId !== user.id)) {
      throw PaymentsErrors.checkoutNotFound()
    }
    const event = this.gateway.simulateEvent(charge, status)
    const outcome = await this.webhooks.handle(event.body, event.checksum)
    const transaction = event.body.data.transaction as { id: string }
    return { outcome, gatewayTransactionId: transaction.id }
  }
}
