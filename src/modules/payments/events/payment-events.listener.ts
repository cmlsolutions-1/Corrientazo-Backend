import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import {
  CheckoutPaymentApprovedEvent,
  PAYMENT_EVENTS,
  RefundRequestedEvent,
} from './payment-events.js'

/**
 * Oyente mínimo: deja constancia en el log (solo identificadores, nunca referencias, montos del
 * pagador ni datos de la pasarela). Los avisos los crea `NotificationsListener`.
 */
@Injectable()
export class PaymentEventsLogListener {
  private readonly logger = new Logger('PaymentEvents')

  @OnEvent(PAYMENT_EVENTS.checkoutApproved)
  onApproved(event: CheckoutPaymentApprovedEvent): void {
    this.logger.log({
      msg: 'Cobro de la compra aprobado',
      checkoutId: event.checkoutId,
      transactionId: event.transactionId,
      source: event.source,
    })
  }

  @OnEvent(PAYMENT_EVENTS.refundRequested)
  onRefundRequested(event: RefundRequestedEvent): void {
    this.logger.log({
      msg: 'Reembolso pendiente de ejecutar',
      refundId: event.refundId,
      orderId: event.orderId,
      checkoutId: event.checkoutId,
    })
  }
}
