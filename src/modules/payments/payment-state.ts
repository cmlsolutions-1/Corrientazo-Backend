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

export const ORDER_PAYMENT_STATUS_LABEL: Record<OrderPaymentStatus, string> = {
  PENDING: 'Pendiente',
  APPROVED: 'Aprobado',
  REJECTED: 'Rechazado',
  REFUNDED: 'Reembolsado',
}
