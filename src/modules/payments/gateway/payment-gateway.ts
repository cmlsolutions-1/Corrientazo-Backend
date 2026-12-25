import type { GatewayPayload } from './wompi-signatures.js'
import type { TransactionStatus } from '../entities/payment-transaction.entity.js'

/** Proveedor guardado en `payment_transaction.gateway` (el simulador imita a Wompi). */
export const WOMPI_GATEWAY = 'WOMPI'
/** URL del checkout web de Wompi (la misma en sandbox y producción; la llave define el ambiente). */
export const WOMPI_WEB_CHECKOUT_URL = 'https://checkout.wompi.co/p/'

export interface ChargeRequest {
  /** Referencia del comercio: el id de la `payment_transaction`. */
  reference: string
  amountInCents: bigint
  currency: string
}

/**
 * Lo que necesitan tanto el widget como el checkout web de Wompi (D-2: el backend no impone
 * ninguno de los dos). El monto sale siempre del servidor.
 */
export interface ChargeSession {
  publicKey: string
  reference: string
  amountInCents: string
  currency: string
  integritySignature: string
  webCheckoutUrl: string
}

/** Estado de una transacción en la pasarela, ya validado y sin datos del pagador. */
export interface GatewayTransaction {
  /** Id de la transacción en la pasarela (`gateway_reference`). */
  id: string
  /** Referencia del comercio que se envió al cobrar. */
  reference: string
  status: TransactionStatus | 'UNKNOWN'
  amountInCents: bigint
  currency: string
  statusMessage: string | null
  /** Para `gateway_payload`: sin tarjeta, correo ni documento del pagador. */
  payload: GatewayPayload
}

export type ParsedEvent =
  | { kind: 'transaction'; transaction: GatewayTransaction }
  /** Evento válido de otro tipo (p. ej. tokens de Nequi): se responde 200 y no se hace nada. */
  | { kind: 'other'; event: string }

export type EventRejection = 'MALFORMED' | 'INVALID_SIGNATURE' | 'STALE'

export class GatewayEventError extends Error {
  constructor(readonly reason: EventRejection) {
    super(reason)
  }
}

/**
 * Puerto de la pasarela de pagos. Adaptadores: `WompiPaymentGateway` (producción) y
 * `FakePaymentGateway` (desarrollo y pruebas), elegidos con `PAYMENT_GATEWAY`.
 */
export abstract class PaymentGateway {
  /** Valor de `payment_transaction.gateway`. */
  abstract readonly name: string
  abstract readonly mode: 'fake' | 'wompi'

  /** Datos firmados para que el frontend abra el cobro. */
  abstract prepareCharge(request: ChargeRequest): ChargeSession

  /**
   * Verifica la firma y la frescura de un evento y lo interpreta.
   * @throws GatewayEventError si está mal formado, la firma no coincide o es demasiado viejo.
   */
  abstract parseEvent(body: unknown, headerChecksum: string | undefined, now: Date): ParsedEvent

  /** Consulta una transacción por su id en la pasarela (conciliación). null = no existe. */
  abstract findTransaction(id: string): Promise<GatewayTransaction | null>
}
