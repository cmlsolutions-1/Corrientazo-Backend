/** Eventos de dominio de pagos (se emiten después del commit). */
export const PAYMENT_EVENTS = {
  checkoutApproved: 'payment.checkout-approved',
  refundRequested: 'payment.refund-requested',
} as const

export type PaymentSource = 'WEBHOOK' | 'MANUAL'

export class CheckoutPaymentApprovedEvent {
  constructor(
    readonly checkoutId: string,
    readonly transactionId: string,
    readonly source: PaymentSource,
  ) {}
}

export class RefundRequestedEvent {
  constructor(
    readonly refundId: string,
    readonly orderId: string,
    readonly checkoutId: string,
  ) {}
}
