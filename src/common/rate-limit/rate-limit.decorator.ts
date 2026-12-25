import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common'
import { ApiTooManyRequestsResponse } from '@nestjs/swagger'
import { ThrottlerGuard } from '@nestjs/throttler'

export const RATE_LIMIT_GROUP = 'rateLimit:group'

/**
 * - `auth`: login y recuperación de contraseña, por IP (AUTH_THROTTLE_*).
 * - `sensitive`: checkout, QR, reseñas, URL de subida y webhook; por IP y, con sesión, también por
 *   usuario (SENSITIVE_THROTTLE_*).
 */
export type RateLimitGroup = 'auth' | 'sensitive'

/** Aplica a la ruta los límites de su grupo (429 TOO_MANY_REQUESTS al superarlos). */
export const RateLimit = (group: RateLimitGroup) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT_GROUP, group),
    UseGuards(ThrottlerGuard),
    ApiTooManyRequestsResponse({
      description: group === 'auth' ? 'Demasiados intentos desde la misma IP' : 'TOO_MANY_REQUESTS',
    }),
  )
