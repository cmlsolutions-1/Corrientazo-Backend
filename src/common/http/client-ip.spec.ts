import type { NextFunction, Request, Response } from 'express'
import { type ClientIpRequest, clientIpMiddleware, lastForwardedIp } from './client-ip.js'

const SECRET = 's'.repeat(32)

function run(headers: Record<string, string>, secret: string | null = SECRET, ip = '127.0.0.1') {
  const req = { headers: { ...headers }, ip, socket: { remoteAddress: ip } } as unknown as Request
  const next = vi.fn() as NextFunction
  clientIpMiddleware(secret ?? undefined)(req, {} as Response, next)
  expect(next).toHaveBeenCalled()
  return req as ClientIpRequest
}

describe('lastForwardedIp', () => {
  it('toma el último salto válido', () => {
    expect(lastForwardedIp('1.1.1.1, 2.2.2.2')).toBe('2.2.2.2')
    expect(lastForwardedIp(' 2001:db8::1 ')).toBe('2001:db8::1')
    expect(lastForwardedIp('basura, 3.3.3.3, nope')).toBe('3.3.3.3')
    expect(lastForwardedIp(undefined)).toBeNull()
    expect(lastForwardedIp('nada')).toBeNull()
  })
})

describe('clientIpMiddleware', () => {
  it('con el secreto, usa la IP reenviada y borra el encabezado del secreto', () => {
    const req = run({ 'x-proxy-secret': SECRET, 'x-forwarded-for': '9.9.9.9' })
    expect(req.clientIp).toBe('9.9.9.9')
    expect(req.headers['x-proxy-secret']).toBeUndefined()
  })

  it('sin secreto, con otro secreto o sin configurarlo, ignora X-Forwarded-For', () => {
    expect(run({ 'x-forwarded-for': '9.9.9.9' }).clientIp).toBe('127.0.0.1')
    expect(run({ 'x-proxy-secret': 'x'.repeat(32), 'x-forwarded-for': '9.9.9.9' }).clientIp).toBe(
      '127.0.0.1',
    )
    expect(run({ 'x-proxy-secret': SECRET, 'x-forwarded-for': '9.9.9.9' }, null).clientIp).toBe(
      '127.0.0.1',
    )
  })

  it('con el secreto pero sin IP reenviada válida, usa la de la conexión', () => {
    expect(run({ 'x-proxy-secret': SECRET }).clientIp).toBe('127.0.0.1')
  })
})
