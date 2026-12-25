import type { ExecutionContext } from '@nestjs/common'
import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ThrottlerModule } from '@nestjs/throttler'
import type { Env } from '../../config/env.schema.js'
import type { AuthenticatedRequest } from '../auth/auth.decorators.js'
import { RATE_LIMIT_GROUP, type RateLimitGroup } from './rate-limit.decorator.js'

const groupOf = (context: ExecutionContext): RateLimitGroup | undefined =>
  Reflect.getMetadata(RATE_LIMIT_GROUP, context.getHandler()) as RateLimitGroup | undefined

const userOf = (context: ExecutionContext): string | undefined =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().user?.id

/**
 * Contadores en memoria (una instancia). Con varias réplicas haría falta un almacenamiento
 * compartido (Redis). Cada límite cuenta por ruta: los contadores de rutas distintas no se suman.
 * El guard de JWT corre antes (APP_GUARD), así que `request.user` ya está resuelto.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            name: 'auth',
            ttl: config.get('AUTH_THROTTLE_TTL', { infer: true }),
            limit: config.get('AUTH_THROTTLE_LIMIT', { infer: true }),
            skipIf: (context) => groupOf(context) !== 'auth',
          },
          {
            name: 'sensitive-ip',
            ttl: config.get('SENSITIVE_THROTTLE_TTL', { infer: true }),
            limit: config.get('SENSITIVE_THROTTLE_IP_LIMIT', { infer: true }),
            skipIf: (context) => groupOf(context) !== 'sensitive',
          },
          {
            name: 'sensitive-user',
            ttl: config.get('SENSITIVE_THROTTLE_TTL', { infer: true }),
            limit: config.get('SENSITIVE_THROTTLE_USER_LIMIT', { infer: true }),
            // Sin sesión (webhook) solo aplica el límite por IP.
            skipIf: (context) => groupOf(context) !== 'sensitive' || !userOf(context),
            getTracker: (_req, context) => `user:${userOf(context) ?? ''}`,
          },
        ],
        errorMessage: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
      }),
    }),
  ],
})
export class RateLimitModule {}
