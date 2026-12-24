import { type ExecutionContext, HttpException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import type { Repository } from 'typeorm'
import type { AppUser } from '../../modules/identity/entities/app-user.entity.js'
import { IS_PUBLIC_KEY, ROLES_KEY } from './auth.decorators.js'
import { JwtAuthGuard } from './jwt-auth.guard.js'
import { RolesGuard } from './roles.guard.js'

const SECRET = 'test-secret-0123456789abcdef0123456789'

function handler() {}
class Controller {}

function contextWith(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext
}

const statusOf = async (promise: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (error) {
    return (error as HttpException).getStatus()
  }
  return 'ok'
}

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({ secret: SECRET })
  const reflector = new Reflector()
  const findOne = vi.fn()
  const guard = new JwtAuthGuard(reflector, jwt, { findOne } as unknown as Repository<AppUser>)
  const bearer = async (payload: object) => `Bearer ${await jwt.signAsync(payload)}`

  afterEach(() => vi.restoreAllMocks())

  it('deja pasar las rutas @Public() sin token', async () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => key === IS_PUBLIC_KEY)
    await expect(guard.canActivate(contextWith({ headers: {} }))).resolves.toBe(true)
  })

  it('rechaza sin token, con otro esquema o con un token de otro tipo', async () => {
    expect(await statusOf(guard.canActivate(contextWith({ headers: {} })))).toBe(401)
    expect(
      await statusOf(guard.canActivate(contextWith({ headers: { authorization: 'Basic abc' } }))),
    ).toBe(401)
    const refreshLike = await bearer({ sub: 'u1', typ: 'refresh' })
    expect(
      await statusOf(guard.canActivate(contextWith({ headers: { authorization: refreshLike } }))),
    ).toBe(401)
  })

  it('carga el usuario: rol de la BD y 403 si está inactivo', async () => {
    const authorization = await bearer({ sub: 'u1', role: 'SUPERADMIN', typ: 'access' })
    findOne.mockResolvedValueOnce({ id: 'u1', email: 'a@b.co', role: 'CUSTOMER', active: true })
    const request: Record<string, unknown> = { headers: { authorization } }
    await expect(guard.canActivate(contextWith(request))).resolves.toBe(true)
    expect(request.user).toEqual({ id: 'u1', email: 'a@b.co', role: 'CUSTOMER' })

    findOne.mockResolvedValueOnce({ id: 'u1', email: 'a@b.co', role: 'CUSTOMER', active: false })
    expect(await statusOf(guard.canActivate(contextWith({ headers: { authorization } })))).toBe(403)

    findOne.mockResolvedValueOnce(null)
    expect(await statusOf(guard.canActivate(contextWith({ headers: { authorization } })))).toBe(401)
  })
})

describe('RolesGuard', () => {
  const reflector = new Reflector()
  const guard = new RolesGuard(reflector)

  it('sin @Roles deja pasar a cualquier autenticado', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined)
    expect(guard.canActivate(contextWith({ user: { role: 'CUSTOMER' } }))).toBe(true)
  })

  it('exige uno de los roles indicados', async () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) =>
      key === ROLES_KEY ? ['SUPERADMIN'] : undefined,
    )
    expect(guard.canActivate(contextWith({ user: { role: 'SUPERADMIN' } }))).toBe(true)
    expect(
      await statusOf(() => guard.canActivate(contextWith({ user: { role: 'CUSTOMER' } }))),
    ).toBe(403)
  })
})
