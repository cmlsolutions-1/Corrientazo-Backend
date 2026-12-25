import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/**
 * Formatos de Wompi (docs.wompi.co, consultados el 2026-12-24; **no verificados contra el
 * sandbox**: no hay llaves de prueba todavía):
 * - Firma de integridad del widget y del checkout web:
 *   `SHA256(<referencia><monto en centavos><moneda><secreto de integridad>)`, en hexadecimal.
 * - Evento: `SHA256(<valores de signature.properties tomados de data><timestamp><secreto de
 *   eventos>)`; llega en `signature.checksum` y en la cabecera `X-Event-Checksum`.
 */

/** COP enteros → centavos, como los pide Wompi (`amount-in-cents`). */
export const toCents = (amount: bigint): bigint => amount * 100n

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

export function integritySignature(
  reference: string,
  amountInCents: bigint,
  currency: string,
  integritySecret: string,
): string {
  return sha256(`${reference}${amountInCents}${currency}${integritySecret}`)
}

/** Lo mínimo que se lee de un evento `transaction.updated`; el resto se ignora. */
export const wompiEventSchema = z.object({
  event: z.string().min(1),
  data: z.record(z.string(), z.unknown()),
  environment: z.string().optional(),
  signature: z.object({
    properties: z.array(z.string().min(1)).min(1),
    checksum: z.string().regex(/^[0-9a-fA-F]{64}$/),
  }),
  timestamp: z.number().int().positive(),
  sent_at: z.string().optional(),
})
export type WompiEvent = z.infer<typeof wompiEventSchema>

export const wompiTransactionSchema = z.object({
  id: z.string().min(1).max(120),
  status: z.string().min(1),
  amount_in_cents: z.number().int().nonnegative(),
  reference: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status_message: z.string().nullish(),
  payment_method_type: z.string().nullish(),
  created_at: z.string().nullish(),
  finalized_at: z.string().nullish(),
})
export type WompiTransaction = z.infer<typeof wompiTransactionSchema>

/** `transaction.id` → `data.transaction.id`. Un valor ausente se concatena vacío (y la firma falla). */
function valueAt(data: Record<string, unknown>, path: string): string {
  let current: unknown = data
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return ''
    current = (current as Record<string, unknown>)[key]
  }
  if (typeof current === 'string' || typeof current === 'number' || typeof current === 'boolean') {
    return String(current)
  }
  return ''
}

export function eventChecksum(event: WompiEvent, eventsSecret: string): string {
  const values = event.signature.properties.map((path) => valueAt(event.data, path)).join('')
  return sha256(`${values}${event.timestamp}${eventsSecret}`)
}

/**
 * Compara en tiempo constante (sin distinguir mayúsculas: la documentación muestra el checksum en
 * mayúsculas). Si llegan la cabecera y el del cuerpo, ambos deben coincidir.
 */
export function isValidEventChecksum(
  event: WompiEvent,
  headerChecksum: string | undefined,
  eventsSecret: string,
): boolean {
  const expected = Buffer.from(eventChecksum(event, eventsSecret), 'utf8')
  const received = [event.signature.checksum, headerChecksum].filter(
    (value): value is string => typeof value === 'string',
  )
  return received.every((value) => {
    const candidate = Buffer.from(value.toLowerCase(), 'utf8')
    return candidate.length === expected.length && timingSafeEqual(candidate, expected)
  })
}

/**
 * Lo que se guarda en `gateway_payload`: solo datos de la transacción, nunca los del pagador
 * (correo, documento, dirección) ni los del medio de pago (tarjeta, teléfono).
 */
export type GatewayPayload = Record<string, string | number | null>

export function sanitizedTransaction(transaction: WompiTransaction): GatewayPayload {
  return {
    id: transaction.id,
    status: transaction.status,
    statusMessage: transaction.status_message ?? null,
    amountInCents: transaction.amount_in_cents,
    currency: transaction.currency,
    reference: transaction.reference,
    paymentMethodType: transaction.payment_method_type ?? null,
    createdAt: transaction.created_at ?? null,
    finalizedAt: transaction.finalized_at ?? null,
  }
}
