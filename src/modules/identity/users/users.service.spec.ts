import type { EventEmitter2 } from '@nestjs/event-emitter'
import type { DataSource } from 'typeorm'
import { ACCOUNT_EVENTS, AccountSuspendedEvent } from '../events/account-events.js'
import type { PasswordHasher } from '../auth/password-hasher.js'
import type { PasswordResetService } from '../auth/password-reset.service.js'
import type { SessionService } from '../auth/session.service.js'
import { UsersService } from './users.service.js'

const user = (id: string, role = 'CUSTOMER') => ({
  id,
  role,
  email: `${id}@corrientazo.demo`,
  fullName: 'Usuario Prueba',
  avatarUrl: null,
  active: false,
  lastLoginAt: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
})

function setup(target: ReturnType<typeof user> | null, activeAdmins: string[] = []) {
  const manager = {
    findOne: vi.fn().mockResolvedValue(target),
    find: vi.fn().mockResolvedValue(activeAdmins.map((id) => ({ id }))),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => Promise<unknown>) => work(manager)),
    manager: { findOneByOrFail: vi.fn().mockResolvedValue(target) },
  } as unknown as DataSource
  const sessions = { revokeAll: vi.fn().mockResolvedValue(undefined) }
  const events = { emit: vi.fn() }
  const service = new UsersService(
    dataSource,
    {} as PasswordHasher,
    {} as PasswordResetService,
    sessions as unknown as SessionService,
    events as unknown as EventEmitter2,
  )
  return { service, manager, sessions, events }
}

describe('UsersService.setActive', () => {
  it('suspender revoca las sesiones en la misma transacción y avisa después (D-20)', async () => {
    const { service, manager, sessions, events } = setup(user('u1'))
    await service.setActive('admin', 'u1', false)
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'u1', active: true },
      { active: false },
    )
    expect(sessions.revokeAll).toHaveBeenCalledWith('u1', manager)
    expect(events.emit).toHaveBeenCalledWith(
      ACCOUNT_EVENTS.suspended,
      new AccountSuspendedEvent('u1', 'CUSTOMER', 'admin'),
    )
  })

  it('suspender una cuenta ya suspendida no vuelve a avisar', async () => {
    const { service, manager, events } = setup(user('u1'))
    manager.update.mockResolvedValueOnce({ affected: 0 })
    await service.setActive('admin', 'u1', false)
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('activar no toca las sesiones ni avisa', async () => {
    const { service, sessions, events } = setup(user('u1'))
    await service.setActive('admin', 'u1', true)
    expect(sessions.revokeAll).not.toHaveBeenCalled()
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('nadie se suspende a sí mismo', async () => {
    const { service, manager } = setup(user('admin', 'SUPERADMIN'), ['admin', 'admin2'])
    await expect(service.setActive('admin', 'admin', false)).rejects.toMatchObject({
      code: 'CANNOT_SUSPEND_SELF',
    })
    expect(manager.update).not.toHaveBeenCalled()
  })

  it('no se suspende al último superadministrador activo', async () => {
    const { service, manager } = setup(user('admin2', 'SUPERADMIN'), ['admin2'])
    await expect(service.setActive('admin', 'admin2', false)).rejects.toMatchObject({
      code: 'LAST_SUPERADMIN',
    })
    expect(manager.update).not.toHaveBeenCalled()
  })

  it('con otro superadmin activo sí se puede, y un usuario inexistente es 404', async () => {
    const { service, manager } = setup(user('admin2', 'SUPERADMIN'), ['admin', 'admin2'])
    await service.setActive('admin', 'admin2', false)
    expect(manager.update).toHaveBeenCalled()
    await expect(setup(null).service.setActive('admin', 'x', false)).rejects.toMatchObject({
      code: 'USER_NOT_FOUND',
    })
  })
})
