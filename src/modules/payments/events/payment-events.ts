/** Eventos de dominio de pagos (se emiten después del commit). */
export const PAYMENT_EVENTS = {
  checkoutApproved: 'payment.checkout-approved',
  refundRequested: 'payment.refund-requested',
  checkoutNotApproved: 'payment.checkout-not-approved',
} as const

export type PaymentSource = 'WEBHOOK' | 'MANUAL'

export class CheckoutPaymentApprovedEvent {
  constructor(
    readonly checkoutId: string,
    readonly transactionId: string,
    readonly source: PaymentSource,
  ) {}
}

/** La pasarela rechazó, anuló o falló el cobro de la compra (aviso al cliente). */
export class CheckoutPaymentNotApprovedEvent {
  constructor(
    readonly checkoutId: string,
    readonly transactionId: string,
    readonly status: 'DECLINED' | 'VOIDED' | 'ERROR',
  ) {}
}

export class RefundRequestedEvent {
  constructor(
    readonly refundId: string,
    readonly orderId: string,
    readonly checkoutId: string,
  ) {}
}
