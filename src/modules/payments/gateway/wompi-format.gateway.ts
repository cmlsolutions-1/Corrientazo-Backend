import {
  TRANSACTION_STATUSES,
  type TransactionStatus,
} from '../entities/payment-transaction.entity.js'
import {
  type ChargeRequest,
  type ChargeSession,
  type GatewayTransaction,
  GatewayEventError,
  type ParsedEvent,
  PaymentGateway,
  WOMPI_GATEWAY,
  WOMPI_WEB_CHECKOUT_URL,
} from './payment-gateway.js'
import {
  integritySignature,
  isValidEventChecksum,
  sanitizedTransaction,
  type WompiTransaction,
  wompiEventSchema,
  wompiTransactionSchema,
} from './wompi-signatures.js'

export interface WompiCredentials {
  publicKey: string
  integritySecret: string
  eventsSecret: string
}

/** Tolerancia para relojes desfasados: un evento "del futuro" más allá de esto se rechaza. */
const FUTURE_TOLERANCE_MS = 5 * 60_000
export const TRANSACTION_UPDATED = 'transaction.updated'

const isKnownStatus = (status: string): status is TransactionStatus =>
  (TRANSACTION_STATUSES as readonly string[]).includes(status)

export function toGatewayTransaction(transaction: WompiTransaction): GatewayTransaction {
  return {
    id: transaction.id,
    reference: transaction.reference,
    status: isKnownStatus(transaction.status) ? transaction.status : 'UNKNOWN',
    amountInCents: BigInt(transaction.amount_in_cents),
    currency: transaction.currency,
    statusMessage: transaction.status_message ?? null,
    payload: sanitizedTransaction(transaction),
  }
}

/**
 * Lo común al adaptador de Wompi y al simulador: ambos firman y verifican con los formatos de
 * Wompi; solo cambian las llaves y la consulta de transacciones.
 */
export abstract class WompiFormatGateway extends PaymentGateway {
  readonly name = WOMPI_GATEWAY

  protected constructor(
    protected readonly credentials: WompiCredentials,
    private readonly maxEventAgeMs: number,
  ) {
    super()
  }

  prepareCharge(request: ChargeRequest): ChargeSession {
    return {
      publicKey: this.credentials.publicKey,
      reference: request.reference,
      amountInCents: request.amountInCents.toString(),
      currency: request.currency,
      integritySignature: integritySignature(
        request.reference,
        request.amountInCents,
        request.currency,
        this.credentials.integritySecret,
      ),
      webCheckoutUrl: WOMPI_WEB_CHECKOUT_URL,
    }
  }

  parseEvent(body: unknown, headerChecksum: string | undefined, now: Date): ParsedEvent {
    const parsed = wompiEventSchema.safeParse(body)
    if (!parsed.success) throw new GatewayEventError('MALFORMED')
    const event = parsed.data
    // La firma va primero: un evento sin firma válida no revela nada más.
    if (!isValidEventChecksum(event, headerChecksum, this.credentials.eventsSecret)) {
      throw new GatewayEventError('INVALID_SIGNATURE')
    }
    const ageMs = now.getTime() - event.timestamp * 1000
    if (ageMs > this.maxEventAgeMs || ageMs < -FUTURE_TOLERANCE_MS) {
      throw new GatewayEventError('STALE')
    }
    if (event.event !== TRANSACTION_UPDATED) return { kind: 'other', event: event.event }
    const transaction = wompiTransactionSchema.safeParse(event.data.transaction)
    if (!transaction.success) throw new GatewayEventError('MALFORMED')
    return { kind: 'transaction', transaction: toGatewayTransaction(transaction.data) }
  }
}
