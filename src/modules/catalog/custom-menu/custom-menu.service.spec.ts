import { HttpException } from '@nestjs/common'
import type { Repository } from 'typeorm'
import type { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import type { CustomMenuOption } from '../entities/custom-menu-option.entity.js'
import type { MenuOptionGroup } from '../entities/menu-option-group.entity.js'
import { CustomMenuService } from './custom-menu.service.js'

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return { status: exception.getStatus(), body: exception.getResponse() as { code: string } }
}

function setup({ groupExists = true, affected = 1 } = {}) {
  const groups = {
    existsBy: vi.fn().mockResolvedValue(groupExists),
    find: vi.fn().mockResolvedValue([
      { id: 3, mealService: 'LUNCH', name: 'Base', sortOrder: 3 },
      { id: 1, mealService: 'DINNER', name: 'Entrada', sortOrder: 1 },
      { id: 2, mealService: 'BREAKFAST', name: 'Base', sortOrder: 1 },
    ]),
  } as unknown as Repository<MenuOptionGroup>
  const options = {
    update: vi.fn().mockResolvedValue({ affected }),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: 'o1' }] }),
  }
  const ownership = {
    restaurantIdOf: vi.fn().mockResolvedValue('r1'),
  } as unknown as RestaurantOwnershipService
  const service = new CustomMenuService(
    groups,
    options as unknown as Repository<CustomMenuOption>,
    ownership,
  )
  vi.spyOn(service, 'findOwn').mockResolvedValue({} as never)
  return { service, options }
}

describe('CustomMenuService', () => {
  it('ordena los grupos por servicio (desayuno, almuerzo, cena)', async () => {
    const { service } = setup()
    expect((await service.listGroups()).map((group) => group.id)).toEqual([2, 3, 1])
  })

  it('rechaza un grupo inexistente', async () => {
    const { service, options } = setup({ groupExists: false })
    const { status, body } = await errorOf(
      service.create('u1', { optionGroupId: 99, name: 'X', price: 1000 }),
    )
    expect([status, body.code]).toEqual([400, 'INVALID_OPTION_GROUP'])
    expect(options.insert).not.toHaveBeenCalled()
  })

  it('edita con un UPDATE filtrado por restaurante; si no afecta filas es 404', async () => {
    const { service, options } = setup({ affected: 0 })
    const { status } = await errorOf(service.update('u1', 'o9', { active: false }))
    expect(status).toBe(404)
    expect(options.update).toHaveBeenCalledWith({ id: 'o9', restaurantId: 'r1' }, { active: false })
  })
})
