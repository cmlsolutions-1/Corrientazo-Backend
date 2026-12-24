import { HttpException, type HttpStatus } from '@nestjs/common'

/**
 * Error de negocio con un `code` estable y un mensaje en español listo para mostrar.
 * `AllExceptionsFilter` lo serializa como `{ statusCode, code, message, details? }`.
 */
export class DomainException extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus,
    readonly details?: unknown,
  ) {
    super({ code, message, ...(details === undefined ? {} : { details }) }, status)
  }
}
