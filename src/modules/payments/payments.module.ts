import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { TypeOrmModule } from '@nestjs/typeorm'
import { type Env, WOMPI_KEYS } from '../../config/env.schema.js'
import { PaymentAdminController } from './admin/payment-admin.controller.js'
import { PaymentAdminService } from './admin/payment-admin.service.js'
import { CheckoutPaymentsService } from './checkout-payments.service.js'
import { OrderPayment } from './entities/order-payment.entity.js'
import { PaymentTransaction } from './entities/payment-transaction.entity.js'
import { PaymentEventsLogListener } from './events/payment-events.listener.js'
import { FakePaymentGateway } from './gateway/fake.gateway.js'
import { PaymentGateway } from './gateway/payment-gateway.js'
import { WompiPaymentGateway } from './gateway/wompi.gateway.js'
import { PaymentLedger } from './payment-ledger.service.js'
import { PaymentLifecycleHooks } from './payment-lifecycle.hooks.js'
import { PaymentSimulatorController } from './payment-simulator.controller.js'
import { PaymentSimulatorService } from './payment-simulator.service.js'
import { PaymentWebhookController } from './webhooks/payment-webhook.controller.js'
import { PaymentWebhookService } from './webhooks/payment-webhook.service.js'

/** `PAYMENT_GATEWAY=wompi` usa el adaptador real; `fake` (por defecto fuera de producción), el simulador. */
function createGateway(config: ConfigService<Env, true>): PaymentGateway {
  const maxAge = config.get('PAYMENT_WEBHOOK_MAX_AGE', { infer: true })
  if (config.get('PAYMENT_GATEWAY', { infer: true }) === 'fake')
    return new FakePaymentGateway(maxAge)
  // env.schema ya exige las cuatro llaves con PAYMENT_GATEWAY=wompi; esto es una red de seguridad.
  const required = (key: (typeof WOMPI_KEYS)[number]): string => {
    const value: string | undefined = config.get(key, { infer: true })
    if (!value) throw new Error(`${key} es obligatoria con PAYMENT_GATEWAY=wompi`)
    return value
  }
  return new WompiPaymentGateway(
    {
      publicKey: required('WOMPI_PUBLIC_KEY'),
      privateKey: required('WOMPI_PRIVATE_KEY'),
      integritySecret: required('WOMPI_INTEGRITY_SECRET'),
      eventsSecret: required('WOMPI_EVENTS_SECRET'),
      apiUrl: config.get('WOMPI_API_URL', { infer: true }),
    },
    maxAge,
  )
}

/**
 * Pagos (Fase 7): estado de cobro por pedido, cobro único por compra con Wompi, webhook,
 * recaudo manual, reembolsos y reintentos. La expiración de la compra (D-12) vive en el módulo
 * de pedidos (`CheckoutExpiryTask`), porque cancela pedidos. Se engancha al pedido con `PaymentLifecycleHooks`.
 */
@Module({
  imports: [TypeOrmModule.forFeature([OrderPayment, PaymentTransaction])],
  controllers: [PaymentWebhookController, PaymentAdminController, PaymentSimulatorController],
  providers: [
    { provide: PaymentGateway, inject: [ConfigService], useFactory: createGateway },
    PaymentLedger,
    PaymentLifecycleHooks,
    CheckoutPaymentsService,
    PaymentWebhookService,
    PaymentAdminService,
    PaymentSimulatorService,
    PaymentEventsLogListener,
  ],
  exports: [PaymentLifecycleHooks, CheckoutPaymentsService],
})
export class PaymentsModule {}
