import type { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import type { OrderPaymentStatus, PaymentConcept } from './entities/order-payment.entity.js'
import type {
  PaymentTransaction,
  TransactionStatus,
} from './entities/payment-transaction.entity.js'

/** `status_detail` de un cobro que expiró sin respuesta de la pasarela (tarea programada). */
export const EXPIRED_DETAIL = 'EXPIRED: sin confirmación de la pasarela a tiempo'

export const isExpired = (transaction: Pick<PaymentTransaction, 'status' | 'statusDetail'>) =>
  transaction.status === 'VOIDED' && transaction.statusDetail === EXPIRED_DETAIL

export type TransitionDecision = 'APPLY' | 'DUPLICATE' | 'IGNORE'

/**
 * Transiciones de un cobro (CHARGE) ante un evento de la pasarela o un recaudo manual:
 * - El mismo estado: duplicado (no se hace nada).
 * - APPROVED es final: nada lo cambia (un APPROVED → DECLINED se ignora y se registra).
 * - Llegar a APPROVED gana sobre cualquier estado no aprobado (PENDING, DECLINED, ERROR o VOIDED
 *   por expiración): el dinero llegó y no se puede perder la constancia (D-13).
 * - Desde PENDING se acepta cualquier resultado; los demás cambios entre estados finales se ignoran.
 */
export function chargeTransition(
  from: TransactionStatus,
  to: TransactionStatus,
): TransitionDecision {
  if (from === to) return 'DUPLICATE'
  if (from === 'APPROVED') return 'IGNORE'
  if (to === 'APPROVED' || from === 'PENDING') return 'APPLY'
  return 'IGNORE'
}

/**
 * Lo que paga el cliente por cada concepto, neto de su descuento de Corrientazo. FOOD + DELIVERY =
 * `total_amount` del pedido.
 */
export function conceptAmount(
  order: Pick<
    CustomerOrder,
    'foodSubtotal' | 'foodDiscountAmount' | 'deliveryFee' | 'deliveryDiscountAmount'
  >,
  concept: PaymentConcept,
): bigint {
  return concept === 'FOOD'
    ? order.foodSubtotal - order.foodDiscountAmount
    : order.deliveryFee - order.deliveryDiscountAmount
}

/** Estados desde los que un concepto pasa a APPROVED cuando llega el dinero. */
export const APPROVABLE_PAYMENT_STATUSES: readonly OrderPaymentStatus[] = ['PENDING', 'REJECTED']

/** `status_detail` del reembolso de un segundo cobro aprobado de la misma compra (D-16). */
export const DUPLICATE_CHARGE_DETAIL =
  'Cobro duplicado: la compra ya tenía otro intento aprobado; reembolso pendiente de ejecutar'

/**
 * Hasta cuándo se puede pagar una compra (D-12, D-16): `PAYMENT_PENDING_TTL` desde que se creó el
 * checkout, no desde cada intento, para que los reintentos no alarguen el plazo.
 */
export const paymentDeadline = (checkoutCreatedAt: Date, ttlMs: number): Date =>
  new Date(checkoutCreatedAt.getTime() + ttlMs)

type ChargeLike = Pick<PaymentTransaction, 'id' | 'status' | 'statusDetail' | 'createdAt'>

/** Del intento más viejo al más reciente (desempate por id, como la BD). */
export const byAttempt = (a: ChargeLike, b: ChargeLike): number =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)

/**
 * El cobro que representa la compra: el aprobado si lo hay (el dinero manda, D-13); si no, el
 * intento más reciente.
 */
export function effectiveCharge<T extends ChargeLike>(charges: readonly T[]): T | null {
  const ordered = [...charges].sort(byAttempt)
  return ordered.find((charge) => charge.status === 'APPROVED') ?? ordered.at(-1) ?? null
}

export type RetryBlock = 'ALREADY_PAID' | 'EXPIRED' | 'STILL_PENDING' | 'ORDERS_CLOSED'

/**
 * ¿Por qué no se puede abrir otro intento de pago (D-16)? `null` = sí se puede.
 * - Ya hay un intento aprobado: no se cobra dos veces.
 * - Pasó el plazo de la compra (o el último intento ya expiró): hay que hacer una compra nueva.
 * - El último intento sigue PENDING: se sigue usando su sesión (Wompi no acepta repetir la
 *   referencia de una transacción ya creada, y abrir otra en paralelo arriesga un doble cobro).
 * - Algún pedido de la compra ya se cerró (rechazado o cancelado): el nuevo cobro tendría que ser
 *   por otro monto y los intentos anteriores ya no cuadrarían; se pide una compra nueva.
 */
export function retryBlock(input: {
  charges: readonly ChargeLike[]
  deadline: Date
  now: Date
  anyOrderClosed: boolean
}): RetryBlock | null {
  const latest = [...input.charges].sort(byAttempt).at(-1)
  if (input.charges.some((charge) => charge.status === 'APPROVED')) return 'ALREADY_PAID'
  if (input.now >= input.deadline || (latest && isExpired(latest))) return 'EXPIRED'
  if (latest?.status === 'PENDING') return 'STILL_PENDING'
  if (input.anyOrderClosed) return 'ORDERS_CLOSED'
  return null
}

/** Estado del cobro que ve el restaurante en sus pedidos (D-15), sin montos ni referencias. */
export const PROVIDER_PAYMENT_STATUSES = [
  'AWAITING_PAYMENT',
  'PAID',
  'NOT_PAID',
  'REFUNDED',
] as const
export type ProviderPaymentStatus = (typeof PROVIDER_PAYMENT_STATUSES)[number]

export const PROVIDER_PAYMENT_LABEL: Record<ProviderPaymentStatus, string> = {
  AWAITING_PAYMENT: 'Esperando pago',
  PAID: 'Pagado',
  NOT_PAID: 'Sin pago',
  REFUNDED: 'Reembolsado',
}

/** Pagado = los dos conceptos (comida y domicilio) aprobados (D-9, D-15, D-19). */
export const isOrderPaid = (payments: ReadonlyArray<{ status: OrderPaymentStatus }>): boolean =>
  payments.length > 0 && payments.every((payment) => payment.status === 'APPROVED')

export function providerPaymentStatus(
  payments: ReadonlyArray<{ status: OrderPaymentStatus }>,
): ProviderPaymentStatus {
  if (isOrderPaid(payments)) return 'PAID'
  if (payments.some((payment) => payment.status === 'REFUNDED')) return 'REFUNDED'
  if (!payments.length || payments.some((payment) => payment.status === 'PENDING')) {
    return 'AWAITING_PAYMENT'
  }
  return 'NOT_PAID'
}

export const ORDER_PAYMENT_STATUS_LABEL: Record<OrderPaymentStatus, string> = {
  PENDING: 'Pendiente',
  APPROVED: 'Aprobado',
  REJECTED: 'Rechazado',
  REFUNDED: 'Reembolsado',
}
