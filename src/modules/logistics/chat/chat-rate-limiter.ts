import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { TooManyRequestsException } from '../../../common/errors/too-many-requests.exception.js'
import type { Env } from '../../../config/env.schema.js'

interface Window {
  count: number
  resetAt: number
}

const SWEEP_AT = 10_000

/**
 * Mensajes de chat por usuario y pedido en una ventana fija (`CHAT_MESSAGE_LIMIT` por
 * `CHAT_MESSAGE_WINDOW`). En memoria, como los intentos de login: con varias réplicas haría
 * falta Redis.
 */
@Injectable()
export class ChatRateLimiter {
  private readonly windows = new Map<string, Window>()
  private readonly limit: number
  private readonly windowMs: number

  constructor(config: ConfigService<Env, true>) {
    this.limit = config.get('CHAT_MESSAGE_LIMIT', { infer: true })
    this.windowMs = config.get('CHAT_MESSAGE_WINDOW', { infer: true })
  }

  /** Cuenta un mensaje; 429 con `Retry-After` si ya se llegó al límite (sin contarlo). */
  consume(userId: string, orderId: string, now = Date.now()): void {
    const key = `${userId}|${orderId}`
    let window = this.windows.get(key)
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + this.windowMs }
      this.windows.set(key, window)
    }
    if (window.count >= this.limit) {
      const seconds = Math.max(1, Math.ceil((window.resetAt - now) / 1000))
      throw new TooManyRequestsException(
        seconds,
        `Estás enviando muchos mensajes. Espera ${seconds} segundo${seconds === 1 ? '' : 's'}.`,
      )
    }
    window.count += 1
    if (this.windows.size > SWEEP_AT) {
      for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k)
    }
  }
}
