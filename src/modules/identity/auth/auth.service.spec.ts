import { HttpException } from '@nestjs/common'
import { QueryFailedError, type DataSource } from 'typeorm'
import type { AppUser } from '../entities/app-user.entity.js'
import { AuthService, googleDisplayName } from './auth.service.js'
import type { GoogleIdTokenVerifier } from './google-id-token.verifier.js'
import type { PasswordHasher } from './password-hasher.js'
import type { SessionService } from './session.service.js'

const uniqueViolation = (constraint: string) =>
  new QueryFailedError('INSERT', [], Object.assign(new Error('dup'), { code: '23505', constraint }))

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return { status: exception.getStatus(), body: exception.getResponse() }
}

function setup(user?: Partial<AppUser> & { passwordHash?: string | null }) {
  const getOne = vi.fn().mockResolvedValue(user)
  const queryBuilder = { addSelect: vi.fn(), where: vi.fn(), getOne }
  queryBuilder.addSelect.mockReturnValue(queryBuilder)
  queryBuilder.where.mockReturnValue(queryBuilder)
  const manager = { createQueryBuilder: vi.fn(() => queryBuilder), update: vi.fn() }
  const dataSource = {
    manager,
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const hasher = {
    hash: vi.fn().mockResolvedValue('$argon2id$hash'),
    verify: vi.fn().mockResolvedValue(true),
  } as unknown as PasswordHasher
  const sessions = {
    issue: vi.fn().mockResolvedValue({ accessToken: 'jwt' }),
  } as unknown as SessionService
  const google = { verify: vi.fn() } as unknown as GoogleIdTokenVerifier
  return {
    service: new AuthService(dataSource, hasher, sessions, google),
    dataSource,
    hasher,
    sessions,
    google,
  }
}

const customer = {
  id: 'u1',
  email: 'a@b.co',
  role: 'CUSTOMER' as const,
  active: true,
  passwordHash: 'h',
}

describe('AuthService', () => {
  describe('login', () => {
    it('emite una sesión y registra last_login_at', async () => {
      const { service, sessions, dataSource } = setup(customer)
      await expect(service.login({ email: 'a@b.co', password: 'x' }, {})).resolves.toEqual({
        accessToken: 'jwt',
      })
      expect(dataSource.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'u1' },
        { lastLoginAt: expect.any(Date) },
      )
      expect(sessions.issue).toHaveBeenCalled()
    })

    it('responde INVALID_CREDENTIALS si el usuario no existe, y aun así verifica', async () => {
      const { service, hasher } = setup(undefined)
      const { status, body } = await errorOf(service.login({ email: 'x@y.co', password: 'x' }, {}))
      expect(status).toBe(401)
      expect(body).toMatchObject({ code: 'INVALID_CREDENTIALS' })
      expect(hasher.verify).toHaveBeenCalledWith(undefined, 'x')
    })

    it('responde INVALID_CREDENTIALS con la clave equivocada aunque la cuenta esté inactiva', async () => {
      const { service, hasher } = setup({ ...customer, active: false })
      vi.mocked(hasher.verify).mockResolvedValue(false)
      const { status } = await errorOf(service.login({ email: 'a@b.co', password: 'mal' }, {}))
      expect(status).toBe(401)
    })

    it('bloquea una cuenta inactiva con la clave correcta (RN-02)', async () => {
      const { service, sessions } = setup({ ...customer, active: false })
      const { status, body } = await errorOf(service.login({ email: 'a@b.co', password: 'x' }, {}))
      expect(status).toBe(403)
      expect(body).toMatchObject({ code: 'ACCOUNT_INACTIVE' })
      expect(sessions.issue).not.toHaveBeenCalled()
    })
  })

  it('register traduce la violación de uq_app_user_email a EMAIL_TAKEN', async () => {
    const { service, dataSource } = setup()
    vi.mocked(dataSource.transaction).mockRejectedValue(uniqueViolation('uq_app_user_email'))
    const { status, body } = await errorOf(
      service.register({ email: 'a@b.co', fullName: 'Ana María', password: '12345678' }, {}),
    )
    expect(status).toBe(409)
    expect(body).toEqual({ code: 'EMAIL_TAKEN', message: 'Este correo ya está registrado.' })
  })

  it('Google sin correo verificado se rechaza antes de tocar la BD', async () => {
    const { service, google, dataSource } = setup()
    vi.mocked(google.verify).mockResolvedValue({
      subject: 's',
      email: 'a@b.co',
      emailVerified: false,
    })
    const { status, body } = await errorOf(service.loginWithGoogle({ credential: 't' }, {}))
    expect(status).toBe(401)
    expect(body).toMatchObject({ code: 'GOOGLE_EMAIL_NOT_VERIFIED' })
    expect(dataSource.transaction).not.toHaveBeenCalled()
  })

  describe('googleDisplayName', () => {
    it('usa el nombre del perfil o la parte local del correo', () => {
      expect(
        googleDisplayName(
          { subject: 's', email: '', emailVerified: true, name: ' Ana ' },
          'a@b.co',
        ),
      ).toBe('Ana')
      expect(
        googleDisplayName({ subject: 's', email: '', emailVerified: true }, 'laura@b.co'),
      ).toBe('laura')
    })

    it('usa el correo completo si el nombre no alcanza los 3 caracteres', () => {
      expect(googleDisplayName({ subject: 's', email: '', emailVerified: true }, 'al@b.co')).toBe(
        'al@b.co',
      )
    })
  })
})
