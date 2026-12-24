import { createHash } from 'node:crypto'

/** Espacio de nombres fijo para los identificadores de demostración (UUID v4 aleatorio). */
const DEMO_NAMESPACE = 'b8f1c2a4-6d3e-4f7a-9c5b-2e8d1a0f3c71'

/**
 * UUID v5 (RFC 9562) derivado del identificador del frontend (`r1`, `p12`, `u-client`…).
 * Así cada ejecución del seed produce los mismos ids y se puede repetir sin duplicar filas.
 */
export function demoId(name: string): string {
  const namespace = Buffer.from(DEMO_NAMESPACE.replaceAll('-', ''), 'hex')
  const hash = createHash('sha1').update(namespace).update(name, 'utf8').digest()
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
