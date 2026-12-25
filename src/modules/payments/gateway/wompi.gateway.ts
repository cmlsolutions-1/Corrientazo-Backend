import type { GatewayTransaction } from './payment-gateway.js'
import {
  toGatewayTransaction,
  type WompiCredentials,
  WompiFormatGateway,
} from './wompi-format.gateway.js'
import { wompiTransactionSchema } from './wompi-signatures.js'

export interface WompiConfig extends WompiCredentials {
  privateKey: string
  /** p. ej. https://sandbox.wompi.co/v1 */
  apiUrl: string
}

const REQUEST_TIMEOUT_MS = 10_000

/**
 * Adaptador real de Wompi. Formatos tomados de la documentación pública; **no verificados contra
 * el sandbox** (no hay llaves de prueba todavía). Nunca registra llaves, secretos ni respuestas
 * crudas.
 */
export class WompiPaymentGateway extends WompiFormatGateway {
  readonly mode = 'wompi'

  constructor(
    private readonly config: WompiConfig,
    maxEventAgeMs: number,
  ) {
    super(config, maxEventAgeMs)
  }

  /** `GET /transactions/{id}` con la llave privada (solo desde el servidor). */
  async findTransaction(id: string): Promise<GatewayTransaction | null> {
    const url = `${this.config.apiUrl.replace(/\/$/, '')}/transactions/${encodeURIComponent(id)}`
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.config.privateKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.status === 404) return null
    if (!response.ok)
      throw new Error(`Wompi respondió ${response.status} al consultar la transacción`)
    const body = (await response.json()) as { data?: unknown }
    const transaction = wompiTransactionSchema.safeParse(body.data)
    if (!transaction.success)
      throw new Error('Wompi devolvió una transacción con un formato inesperado')
    return toGatewayTransaction(transaction.data)
  }
}
