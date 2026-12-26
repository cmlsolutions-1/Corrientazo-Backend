import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common'
import { ApiTooManyRequestsResponse } from '@nestjs/swagger'
import { ApiErrorResponseDto } from '../errors/api-error.dto.js'
import { AppThrottlerGuard } from './app-throttler.guard.js'

export const RATE_LIMIT_GROUP = 'rateLimit:group'

/**
 * - `login`: por IP real del cliente, holgado (AUTH_THROTTLE_*). La fuerza bruta la frena
 *   `LoginAttemptsInterceptor`, por correo + IP y solo con intentos fallidos (AUTH_FAILURE_*).
 * - `recovery`: por IP, holgado, y por correo + IP (AUTH_RECOVERY_*).
 * - `sensitive`: checkout, QR, reseñas, URL de subida y webhook; por IP y, con sesión, también por
 *   usuario (SENSITIVE_THROTTLE_*).
 */
export type RateLimitGroup = 'login' | 'recovery' | 'sensitive'

/** Aplica a la ruta los límites de su grupo (429 TOO_MANY_REQUESTS con `Retry-After`). */
export const RateLimit = (group: RateLimitGroup) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT_GROUP, group),
    UseGuards(AppThrottlerGuard),
    ApiTooManyRequestsResponse({
      description: 'TOO_MANY_REQUESTS, con el encabezado Retry-After (segundos)',
      type: ApiErrorResponseDto,
    }),
  )
