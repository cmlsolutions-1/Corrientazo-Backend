import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import type { Response } from 'express'
import { STATUS_CODES } from 'node:http'
import { TooManyRequestsException } from './too-many-requests.exception.js'
import type { ApiErrorBody } from './api-error.js'
import { mapDatabaseError } from './database-error.mapper.js'

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
}

const DEFAULT_MESSAGES: Record<number, string> = {
  400: 'La solicitud no es válida.',
  401: 'Debes iniciar sesión.',
  403: 'No tienes permiso para realizar esta acción.',
  404: 'El recurso solicitado no existe.',
  409: 'La solicitud entra en conflicto con el estado actual.',
  422: 'Los datos no se pueden procesar.',
  429: 'Demasiadas solicitudes. Intenta de nuevo en un momento.',
  503: 'El servicio no está disponible en este momento.',
}

const INTERNAL_ERROR: ApiErrorBody = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  code: 'INTERNAL_ERROR',
  message: 'Ocurrió un error inesperado. Intenta de nuevo más tarde.',
}

/**
 * Filtro global: toda respuesta de error sale con el formato `ApiErrorBody`.
 * - `HttpException`: respeta su estado; si su cuerpo trae `code`, `message` o `details`, los usa.
 * - Errores de validación (`ValidationPipe`): `VALIDATION_ERROR` con la lista de problemas.
 * - Violaciones de integridad de PostgreSQL: 409, 422 o 400 (ver `mapDatabaseError`).
 * - Cualquier otro error: 500 genérico; el detalle solo va al log.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const body = this.toBody(exception)
    const response = host.switchToHttp().getResponse<Response>()
    if (exception instanceof TooManyRequestsException) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds))
    }
    response.status(body.statusCode).json(body)
  }

  toBody(exception: unknown): ApiErrorBody {
    if (exception instanceof HttpException) {
      const body = fromHttpException(exception)
      if (body.statusCode >= 500) {
        this.logger.error(
          { code: body.code, details: body.details },
          'Respuesta de error del servidor',
        )
      }
      return body
    }

    const database = mapDatabaseError(exception)
    if (database) {
      this.logger.warn(
        { code: database.code, details: database.details },
        'Violación de integridad',
      )
      return database
    }

    this.logger.error(
      { err: exception instanceof Error ? exception : String(exception) },
      'Error no controlado',
    )
    return INTERNAL_ERROR
  }
}

function fromHttpException(exception: HttpException): ApiErrorBody {
  const statusCode = exception.getStatus()
  const response = exception.getResponse()
  const fallback = {
    statusCode,
    code: DEFAULT_CODES[statusCode] ?? (statusCode >= 500 ? INTERNAL_ERROR.code : 'ERROR'),
    message: DEFAULT_MESSAGES[statusCode] ?? exception.message,
  }
  if (typeof response === 'string') return { ...fallback, message: response }
  if (typeof response !== 'object' || response === null) return fallback

  const { code, message, details, error } = response as Record<string, unknown>
  // ValidationPipe devuelve `message` como lista de problemas.
  if (Array.isArray(message)) {
    return {
      statusCode,
      code: typeof code === 'string' ? code : 'VALIDATION_ERROR',
      message: 'Los datos enviados no son válidos.',
      details: message,
    }
  }
  return {
    statusCode,
    code: typeof code === 'string' ? code : fallback.code,
    message: isCustomMessage(message, error, statusCode) ? message : fallback.message,
    ...(details === undefined ? {} : { details }),
  }
}

/**
 * Un mensaje escrito por la app (p. ej. `new ConflictException('El correo ya existe')`) se
 * conserva. Los que genera Nest en inglés (`'Not Found'`, `'Cannot GET /x'`) se reemplazan por
 * el mensaje en español del estado.
 */
function isCustomMessage(message: unknown, error: unknown, statusCode: number): message is string {
  return (
    typeof message === 'string' &&
    message.length > 0 &&
    message !== error &&
    message !== STATUS_CODES[statusCode] &&
    !/^Cannot [A-Z]+ \//.test(message)
  )
}
