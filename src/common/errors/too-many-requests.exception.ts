import { HttpStatus } from '@nestjs/common'
import { DomainException } from './domain.exception.js'

/** "Espera 45 segundos" / "Espera 15 minutos". */
export function waitText(seconds: number): string {
  if (seconds < 60) return `Espera ${seconds} segundo${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `Espera ${minutes} minuto${minutes === 1 ? '' : 's'}`
}

/**
 * 429 con `Retry-After` (segundos): el filtro global agrega el encabezado. `details.retryAfterSeconds`
 * lleva el mismo valor para el frontend.
 */
export class TooManyRequestsException extends DomainException {
  constructor(
    readonly retryAfterSeconds: number,
    message = `Demasiados intentos. ${waitText(retryAfterSeconds)} e inténtalo de nuevo.`,
    code = 'TOO_MANY_REQUESTS',
  ) {
    super(code, message, HttpStatus.TOO_MANY_REQUESTS, { retryAfterSeconds })
  }
}
