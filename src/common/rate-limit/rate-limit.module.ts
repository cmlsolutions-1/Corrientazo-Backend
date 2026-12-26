import type { ExecutionContext } from '@nestjs/common'
import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ThrottlerModule } from '@nestjs/throttler'
import type { Request } from 'express'
import type { Env } from '../../config/env.schema.js'
import type { AuthenticatedRequest } from '../auth/auth.decorators.js'
import { clientIpOf } from '../http/client-ip.js'
import { RATE_LIMIT_GROUP, type RateLimitGroup } from './rate-limit.decorator.js'

const groupOf = (context: ExecutionContext): RateLimitGroup | undefined =>
  Reflect.getMetadata(RATE_LIMIT_GROUP, context.getHandler()) as RateLimitGroup | undefined

const userOf = (context: ExecutionContext): string | undefined =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().user?.id

const ipTracker = (req: Record<string, unknown>) => `ip:${clientIpOf(req as unknown as Request)}`

/** Correo normalizado del cuerpo (recuperación de contraseña). */
export const emailOf = (req: Record<string, unknown>): string => {
  const body = req.body as { email?: unknown } | undefined
  return typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
}

/**
 * Contadores en memoria (una instancia). Con varias réplicas haría falta un almacenamiento
 * compartido (Redis). Cada límite cuenta por ruta: los contadores de rutas distintas no se suman.
 * La IP es la real del cliente (`clientIpMiddleware`: TRUST_PROXY o el secreto del intermediario).
 * El guard de JWT corre antes (APP_GUARD), así que `request.user` ya está resuelto.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            name: 'auth-ip',
            ttl: config.get('AUTH_THROTTLE_TTL', { infer: true }),
            limit: config.get('AUTH_THROTTLE_LIMIT', { infer: true }),
            skipIf: (context) => !['login', 'recovery'].includes(groupOf(context) ?? ''),
            getTracker: ipTracker,
          },
          {
            name: 'recovery-account',
            ttl: config.get('AUTH_RECOVERY_WINDOW', { infer: true }),
            limit: config.get('AUTH_RECOVERY_LIMIT', { infer: true }),
            skipIf: (context) => groupOf(context) !== 'recovery',
            getTracker: (req) => `account:${emailOf(req)}|${ipTracker(req)}`,
          },
          {
            name: 'sensitive-ip',
            ttl: config.get('SENSITIVE_THROTTLE_TTL', { infer: true }),
            limit: config.get('SENSITIVE_THROTTLE_IP_LIMIT', { infer: true }),
            skipIf: (context) => groupOf(context) !== 'sensitive',
            getTracker: ipTracker,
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
      }),
    }),
  ],
})
export class RateLimitModule {}
