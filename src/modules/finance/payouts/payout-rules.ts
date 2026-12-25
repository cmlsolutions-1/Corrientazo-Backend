/**
 * Reglas puras de las liquidaciones (RN-29): `payoutReadiness` de lib/corrientazo.ts, más dos
 * condiciones conservadoras del backend, y la validación de la cuenta enmascarada.
 */
import type { OrderStatus } from '../../ordering/entities/customer-order.entity.js'

export type PayoutBlockCode =
  | 'DELIVERY_NOT_VERIFIED'
  | 'DELIVERY_NOT_REVIEWED'
  | 'COLLECTION_NOT_CONFIRMED'
  | 'REFUND_INVOLVED'
  | 'PAYOUT_ALREADY_PAID'
  | 'PAYOUT_ALREADY_AUTHORIZED'
  | 'PAYOUT_ACCOUNT_MISSING'
  | 'NET_NOT_POSITIVE'

export interface PayoutBlock {
  code: PayoutBlockCode
  message: string
}

/** Lo que la regla necesita saber de un pedido y de uno de sus proveedores. */
export interface PayoutFacts {
  status: OrderStatus
  pickedUpAt: Date | null
  deliveredAt: Date | null
  financesPostedAt: Date | null
  reviewedAt: Date | null
  /** Los dos conceptos de cobro (comida y domicilio) del pedido están APPROVED. */
  collectionApproved: boolean
  /** El pedido tiene una transacción REFUND (pendiente o ejecutada). */
  hasRefund: boolean
  payout: { paidAt: Date | null } | null
  account: { beneficiaryLabel: string; destinationMasked: string } | null
  net: bigint
}

const block = (code: PayoutBlockCode, message: string): PayoutBlock => ({ code, message })

/**
 * `null` si se puede autorizar; si no, el primer motivo, en el orden y con los mensajes del
 * frontend. Un pedido NO_RECIBIDO nunca llega a DELIVERED, así que no se liquida (D-4, pendiente).
 */
export function payoutReadiness(facts: PayoutFacts): PayoutBlock | null {
  if (
    facts.status !== 'DELIVERED' ||
    !facts.pickedUpAt ||
    !facts.deliveredAt ||
    !facts.financesPostedAt
  ) {
    return block(
      'DELIVERY_NOT_VERIFIED',
      'Falta verificar la recogida y la entrega con los QR del pedido.',
    )
  }
  if (!facts.reviewedAt) {
    return block('DELIVERY_NOT_REVIEWED', 'Superadministración debe corroborar la entrega.')
  }
  if (!facts.collectionApproved) {
    return block('COLLECTION_NOT_CONFIRMED', 'Falta corroborar el recaudo del cliente en Wompi.')
  }
  // Conservador (no está en el frontend): con un reembolso de por medio no se paga a nadie.
  if (facts.hasRefund) {
    return block(
      'REFUND_INVOLVED',
      'El pedido tiene un reembolso registrado; no se liquida a los proveedores.',
    )
  }
  if (facts.payout?.paidAt) {
    return block(
      'PAYOUT_ALREADY_PAID',
      'Este proveedor ya tiene un pago registrado para el pedido.',
    )
  }
  if (facts.payout) return block('PAYOUT_ALREADY_AUTHORIZED', 'El pago ya fue autorizado.')
  if (!facts.account?.beneficiaryLabel.trim() || !facts.account.destinationMasked.trim()) {
    return block(
      'PAYOUT_ACCOUNT_MISSING',
      'Vincula el beneficiario y su cuenta en el perfil del proveedor.',
    )
  }
  if (facts.net <= 0n) return block('NET_NOT_POSITIVE', 'El neto del proveedor debe ser positivo.')
  return null
}

/** Dígitos visibles que admite una cuenta enmascarada ("••••1234"). */
export const MAX_VISIBLE_DIGITS = 4

/**
 * La cuenta se describe con sus dígitos ocultos (`/[•*]/`, como el frontend y el CHECK
 * `ck_payout_account_masked`). Además, conservador: a lo sumo cuatro dígitos visibles en total,
 * para que nunca se guarde un número completo con un asterisco al final (D-17).
 */
export function isMaskedDestination(value: string): boolean {
  if (!/[•*]/.test(value)) return false
  return (value.match(/\d/g)?.length ?? 0) <= MAX_VISIBLE_DIGITS
}
