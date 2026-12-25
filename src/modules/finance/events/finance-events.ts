import type { BeneficiaryType } from '../entities/provider-payout.entity.js'

/** Eventos de dominio de finanzas (se emiten después del commit). */
export const FINANCE_EVENTS = {
  payoutPaid: 'finance.payout-paid',
} as const

/** El admin registró el pago de una liquidación (aviso al proveedor). Sin referencia ni cuenta. */
export class PayoutPaidEvent {
  constructor(
    readonly orderId: string,
    readonly beneficiaryType: BeneficiaryType,
  ) {}
}
