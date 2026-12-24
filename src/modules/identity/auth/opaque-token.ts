import { createHash, randomBytes } from 'node:crypto'

/** Token aleatorio de 256 bits para refresh tokens y enlaces de un solo uso. */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

/** SHA-256 en hex (64 caracteres, `char(64)`): en la BD nunca se guarda el token en claro. */
export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}
