import { HttpException } from '@nestjs/common'
import type { DataSource, Repository } from 'typeorm'
import type { City } from '../../territory/entities/city.entity.js'
import type { CustomerAddress } from '../entities/customer-address.entity.js'
import { AddressesService } from './addresses.service.js'

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return { status: exception.getStatus(), body: exception.getResponse() as { code: string } }
}

function setup({ hasDefault = false, current = null as Partial<CustomerAddress> | null } = {}) {
  const manager = {
    query: vi.fn().mockResolvedValue([]),
    existsBy: vi.fn().mockResolvedValue(hasDefault),
    findOneBy: vi.fn().mockResolvedValue(current),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: 'a1' }] }),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const cities = { existsBy: vi.fn().mockResolvedValue(true) } as unknown as Repository<City>
  const service = new AddressesService({} as Repository<CustomerAddress>, cities, dataSource)
  vi.spyOn(service, 'findOwn').mockResolvedValue({} as never)
  return { service, manager }
}

const base = { label: 'Casa', cityId: 'c1', sector: 'Centro', addressLine: 'Calle 1' }

describe('AddressesService', () => {
  it('la primera dirección queda como principal y se serializa por cliente', async () => {
    const { service, manager } = setup()
    await service.create('u1', base)
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('FOR NO KEY UPDATE'), ['u1'])
    expect(manager.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ isDefault: true, latitude: null, longitude: null, reference: '' }),
    )
  })

  it('marcar una nueva como principal quita la anterior en la misma transacción', async () => {
    const { service, manager } = setup({ hasDefault: true })
    await service.create('u1', { ...base, isDefault: true, latitude: 4.5369, longitude: -75.6803 })
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 'u1', isDefault: true },
      { isDefault: false },
    )
    expect(manager.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ isDefault: true, latitude: '4.536900', longitude: '-75.680300' }),
    )
  })

  it('exige latitud y longitud juntas', async () => {
    const { service } = setup()
    expect((await errorOf(service.create('u1', { ...base, latitude: 4.5 }))).status).toBe(400)
  })

  it('no deja desmarcar la principal', async () => {
    const { service } = setup({ current: { id: 'a1', isDefault: true } })
    const { status, body } = await errorOf(service.update('u1', 'a1', { isDefault: false }))
    expect([status, body.code]).toEqual([409, 'DEFAULT_ADDRESS_REQUIRED'])
  })

  it('al borrar la principal, promueve la más antigua', async () => {
    const { service, manager } = setup({ current: { id: 'a1', isDefault: true } })
    await service.remove('u1', 'a1')
    expect(manager.delete).toHaveBeenCalledWith(expect.anything(), { id: 'a1' })
    expect(manager.query).toHaveBeenLastCalledWith(
      expect.stringContaining('ORDER BY created_at, id LIMIT 1'),
      ['u1'],
    )
  })

  it('la dirección de otro cliente es 404', async () => {
    const { service } = setup({ current: null })
    expect((await errorOf(service.remove('u1', 'a9'))).status).toBe(404)
  })
})
