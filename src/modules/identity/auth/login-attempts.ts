import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request } from 'express'
import { type Observable, tap } from 'rxjs'
import { DomainException } from '../../../common/errors/domain.exception.js'
import {
  TooManyRequestsException,
  waitText,
} from '../../../common/errors/too-many-requests.exception.js'
import { clientIpOf } from '../../../common/http/client-ip.js'
import type { Env } from '../../../config/env.schema.js'

interface Window {
  failures: number
  resetAt: number
}

/** Limpieza oportunista: no más de este número de claves vivas sin barrer las vencidas. */
const SWEEP_AT = 10_000

/**
 * Intentos de login fallidos por correo + IP, en memoria (una instancia; con varias réplicas haría
 * falta Redis). Solo cuentan las credenciales inválidas: un login exitoso borra el contador, así que
 * los usuarios legítimos no consumen el cupo. Un atacante contra una cuenta bloquea solo su
 * combinación correo + IP, no al resto de usuarios ni a la misma persona desde otra red.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly windows = new Map<string, Window>()
  private readonly limit: number
  private readonly windowMs: number

  constructor(config: ConfigService<Env, true>) {
    this.limit = config.get('AUTH_FAILURE_LIMIT', { infer: true })
    this.windowMs = config.get('AUTH_FAILURE_WINDOW', { infer: true })
  }

  static key(email: string, ip: string): string {
    return `${email.trim().toLowerCase()}|${ip}`
  }

  /** Segundos que faltan para poder intentar de nuevo, o 0 si no está bloqueado. */
  blockedFor(key: string, now = Date.now()): number {
    const window = this.current(key, now)
    if (!window || window.failures < this.limit) return 0
    return Math.max(1, Math.ceil((window.resetAt - now) / 1000))
  }

  recordFailure(key: string, now = Date.now()): void {
    const window = this.current(key, now)
    if (window) window.failures += 1
    else this.windows.set(key, { failures: 1, resetAt: now + this.windowMs })
    if (this.windows.size > SWEEP_AT) this.sweep(now)
  }

  reset(key: string): void {
    this.windows.delete(key)
  }

  private current(key: string, now: number): Window | undefined {
    const window = this.windows.get(key)
    if (window && window.resetAt <= now) {
      this.windows.delete(key)
      return undefined
    }
    return window
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key)
  }
}

/** Aplica `LoginAttemptsService` a `POST /auth/login` sin tocar `AuthService`. */
@Injectable()
export class LoginAttemptsInterceptor implements NestInterceptor {
  constructor(private readonly attempts: LoginAttemptsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>()
    const body = req.body as { email?: unknown } | undefined
    const email = typeof body?.email === 'string' ? body.email : ''
    const key = LoginAttemptsService.key(email, clientIpOf(req))
    const wait = this.attempts.blockedFor(key)
    if (wait > 0) {
      throw new TooManyRequestsException(
        wait,
        `Demasiados intentos fallidos con este correo. ${waitText(wait)} e inténtalo de nuevo, ` +
          'o recupera tu contraseña.',
      )
    }
    return next.handle().pipe(
      tap({
        next: () => this.attempts.reset(key),
        error: (error: unknown) => {
          if (error instanceof DomainException && error.code === 'INVALID_CREDENTIALS') {
            this.attempts.recordFailure(key)
          }
        },
      }),
    )
  }
}
