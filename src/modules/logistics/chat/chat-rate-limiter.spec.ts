import type { ConfigService } from '@nestjs/config'
import type { Env } from '../../../config/env.schema.js'
import { ChatRateLimiter } from './chat-rate-limiter.js'

const limiter = () =>
  new ChatRateLimiter({
    get: (key: string) => (key === 'CHAT_MESSAGE_LIMIT' ? 2 : 60_000),
  } as unknown as ConfigService<Env, true>)

describe('ChatRateLimiter', () => {
  it('por usuario y pedido; 429 con los segundos que faltan; la ventana se reinicia', () => {
    const chat = limiter()
    chat.consume('u1', 'o1', 0)
    chat.consume('u1', 'o1', 1000)
    chat.consume('u1', 'o2', 1000) // otro pedido: cupo aparte
    chat.consume('u2', 'o1', 1000) // el otro participante: cupo aparte
    expect(() => chat.consume('u1', 'o1', 30_000)).toThrow(
      expect.objectContaining({ retryAfterSeconds: 30, code: 'TOO_MANY_REQUESTS' }),
    )
    chat.consume('u1', 'o1', 60_000)
  })
})
