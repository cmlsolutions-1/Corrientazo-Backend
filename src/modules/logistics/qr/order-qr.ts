import { randomBytes, timingSafeEqual } from 'node:crypto'

export type QrStage = 'pickup' | 'delivery'

const QR_PREFIX = 'corrientazo:v1'
const TOKEN_BYTES = 20 // 40 caracteres hex (`ck_delivery_qr_format`)

/** Token aleatorio de un QR (`createQrToken` del frontend), del CSPRNG del sistema. */
export function newQrToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex')
}

/** Contenido del QR (`orderQrPayload`): `corrientazo:v1:<etapa>:<orderId>:<token>`. */
export function qrPayload(stage: QrStage, orderId: string, token: string): string {
  return `${QR_PREFIX}:${stage}:${orderId}:${token}`
}

export interface ParsedQr {
  stage: QrStage
  orderId: string
  token: string
}

/** Interpreta lo escaneado; null si no tiene el formato de un QR de Corrientazo. */
export function parseQr(scanned: string): ParsedQr | null {
  const match = /^corrientazo:v1:(pickup|delivery):([0-9a-f-]{36}):([0-9a-f]{40})$/.exec(
    scanned.trim(),
  )
  if (!match) return null
  return { stage: match[1] as QrStage, orderId: match[2], token: match[3] }
}

/**
 * ¿Lo escaneado es el QR de esta etapa de este pedido? (`matchesOrderQr`). La etapa y el pedido
 * no son secretos; el token se compara en tiempo constante.
 */
export function matchesQr(
  scanned: string,
  stage: QrStage,
  orderId: string,
  expectedToken: string | null,
): boolean {
  const parsed = parseQr(scanned)
  if (!parsed || !expectedToken) return false
  if (parsed.stage !== stage || parsed.orderId !== orderId.toLowerCase()) return false
  const actual = Buffer.from(parsed.token)
  const expected = Buffer.from(expectedToken)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
