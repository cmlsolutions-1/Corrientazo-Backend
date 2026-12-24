import { Logger } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { Env } from '../../config/env.schema.js'
import { LogMailService } from './log-mail.service.js'

const config = (NODE_ENV: string, MAIL_DEV_LOG_LINKS: boolean) =>
  ({
    get: (key: string) => ({ NODE_ENV, MAIL_DEV_LOG_LINKS })[key],
  }) as unknown as ConfigService<Env, true>

const mail = {
  to: 'cliente@example.com',
  fullName: 'Camila',
  link: 'http://localhost:3000/restablecer-contrasena?token=SECRETO',
  expiresAt: new Date(),
}

describe('LogMailService', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['production', true],
    ['test', true],
    ['development', false],
  ])(
    'con NODE_ENV=%s y MAIL_DEV_LOG_LINKS=%s no registra el enlace ni el correo',
    async (env, flag) => {
      await new LogMailService(config(env, flag)).sendPasswordReset(mail)
      const logged = JSON.stringify(warn.mock.calls)
      expect(logged).not.toContain('SECRETO')
      expect(logged).not.toContain('cliente@example.com')
    },
  )

  it('solo en desarrollo y con la opción explícita registra el enlace', async () => {
    await new LogMailService(config('development', true)).sendInvitation({
      ...mail,
      role: 'COURIER',
    })
    expect(JSON.stringify(warn.mock.calls)).toContain('SECRETO')
  })
})
