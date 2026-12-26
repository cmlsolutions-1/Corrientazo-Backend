import type { ConfigService } from '@nestjs/config'
import type { Env } from '../../../config/env.schema.js'
import { LoginAttemptsService } from './login-attempts.js'

const config = (limit: number, windowMs: number) =>
  ({
    get: (key: string) => (key === 'AUTH_FAILURE_LIMIT' ? limit : windowMs),
  }) as unknown as ConfigService<Env, true>

describe('LoginAttemptsService', () => {
  const key = LoginAttemptsService.key(' Camila@Example.com ', '10.0.0.1')

  it('normaliza el correo en la clave', () => {
    expect(key).toBe('camila@example.com|10.0.0.1')
  })

  it('bloquea al llegar al límite de fallos y dice cuánto esperar', () => {
    const attempts = new LoginAttemptsService(config(3, 60_000))
    const t0 = 1_000_000
    for (let i = 0; i < 2; i++) attempts.recordFailure(key, t0)
    expect(attempts.blockedFor(key, t0)).toBe(0)
    attempts.recordFailure(key, t0)
    expect(attempts.blockedFor(key, t0 + 15_000)).toBe(45)
    expect(attempts.blockedFor(key, t0 + 60_000)).toBe(0)
  })

  it('un login exitoso borra el contador; otra IP u otro correo no se afectan', () => {
    const attempts = new LoginAttemptsService(config(1, 60_000))
    attempts.recordFailure(key)
    expect(attempts.blockedFor(key)).toBeGreaterThan(0)
    expect(attempts.blockedFor(LoginAttemptsService.key('camila@example.com', '10.0.0.2'))).toBe(0)
    expect(attempts.blockedFor(LoginAttemptsService.key('laura@example.com', '10.0.0.1'))).toBe(0)
    attempts.reset(key)
    expect(attempts.blockedFor(key)).toBe(0)
  })
})
