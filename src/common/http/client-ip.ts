import { timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import type { NextFunction, Request, Response } from 'express'

export const PROXY_SECRET_HEADER = 'x-proxy-secret'

/** La petición con la IP real del cliente ya resuelta (ver `clientIpMiddleware`). */
export type ClientIpRequest = Request & { clientIp?: string }

/** IP del cliente: la resuelta por el middleware o, si no corrió, la de Express. */
export const clientIpOf = (req: Request): string =>
  (req as ClientIpRequest).clientIp ?? req.ip ?? req.socket.remoteAddress ?? 'unknown'

const sameSecret = (sent: string, expected: string): boolean => {
  const a = Buffer.from(sent)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Última IP válida de `X-Forwarded-For`: la que agregó el salto más cercano (el intermediario de
 * confianza). Las anteriores las puede escribir el propio cliente.
 */
export function lastForwardedIp(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header.join(',') : header
  if (!value) return null
  const hops = value
    .split(',')
    .map((hop) => hop.trim())
    .filter((hop) => isIP(hop) !== 0)
  return hops.at(-1) ?? null
}

/**
 * Resuelve la IP real del cliente una sola vez por petición:
 * - Con `X-Proxy-Secret` igual a TRUSTED_PROXY_SECRET (el intermediario de Next), la última IP de
 *   `X-Forwarded-For`.
 * - Si no, `req.ip` de Express, que solo usa `X-Forwarded-For` cuando la conexión viene de
 *   TRUST_PROXY. Así un navegador que llama directo no puede falsificar su IP.
 * El encabezado del secreto se borra para que nada lo registre.
 */
export function clientIpMiddleware(secret: string | undefined) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const sent = req.headers[PROXY_SECRET_HEADER]
    delete req.headers[PROXY_SECRET_HEADER]
    let ip: string | null = null
    if (secret && typeof sent === 'string' && sameSecret(sent, secret)) {
      ip = lastForwardedIp(req.headers['x-forwarded-for'])
    }
    ;(req as ClientIpRequest).clientIp = ip ?? req.ip ?? req.socket.remoteAddress ?? 'unknown'
    next()
  }
}
