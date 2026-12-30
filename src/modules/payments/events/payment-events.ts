/** Eventos de dominio de pagos (se emiten después del commit). */
export const PAYMENT_EVENTS = {
  checkoutApproved: 'payment.checkout-approved',
  refundRequested: 'payment.refund-requested',
  checkoutNotApproved: 'payment.checkout-not-approved',
} as const

export type PaymentSource = 'WEBHOOK' | 'MANUAL'

/** Un pedido cuyo cobro acaba de quedar aprobado con este evento. */
export interface ApprovedOrder {
  orderId: string
  /** true = el pedido ya estaba rechazado o cancelado (queda con reembolso pendiente, D-13). */
  released: boolean
}

/**
 * El cobro de la compra quedó aprobado. `orders` son los pedidos que pasaron a pagados con este
 * evento (vacío si era un cobro duplicado): el cliente recibe "pago aprobado" y el restaurante el
 * aviso de pedido nuevo de los que siguen vivos (D-15).
 */
export class CheckoutPaymentApprovedEvent {
  constructor(
    readonly checkoutId: string,
    readonly transactionId: string,
    readonly source: PaymentSource,
    readonly orders: readonly ApprovedOrder[] = [],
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

/** `orderId` null = reembolso de un cobro duplicado de la compra (D-16), no de un pedido. */
export class RefundRequestedEvent {
  constructor(
    readonly refundId: string,
    readonly orderId: string | null,
    readonly checkoutId: string,
  ) {}
}
