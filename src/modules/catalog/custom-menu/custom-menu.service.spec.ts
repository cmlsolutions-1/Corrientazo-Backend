import { HttpException } from '@nestjs/common'
import type { Repository } from 'typeorm'
import type { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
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

/** QueryBuilder encadenable que resuelve `getExists` / `getMany` con lo dado. */
function chain(result: { exists?: boolean; rows?: unknown[] }) {
  const builder: Record<string, unknown> = {}
  for (const name of [
    'innerJoin',
    'innerJoinAndSelect',
    'where',
    'andWhere',
    'orderBy',
    'addOrderBy',
  ]) {
    builder[name] = vi.fn(() => builder)
  }
  builder.getExists = vi.fn().mockResolvedValue(result.exists ?? true)
  builder.getMany = vi.fn().mockResolvedValue(result.rows ?? [])
  return builder
}

const lunchBase = { id: 3, mealService: 'LUNCH', name: 'Base', sortOrder: 1 }
const lunchProtein = { id: 4, mealService: 'LUNCH', name: 'Proteína', sortOrder: 2 }
const breakfastBase = { id: 2, mealService: 'BREAKFAST', name: 'Base', sortOrder: 1 }
const option = (id: string, optionGroup: object, price: bigint) => ({
  id,
  optionGroup,
  name: `Opción ${id}`,
  description: 'Desc',
  price,
  active: true,
  restaurantId: 'r1',
})

function setup({
  groupExists = true,
  affected = 1,
  restaurantVisible = true,
  rows = [] as unknown[],
} = {}) {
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
    createQueryBuilder: vi.fn(() => chain({ rows })),
  }
  const restaurants = {
    createQueryBuilder: vi.fn(() => chain({ exists: restaurantVisible })),
  } as unknown as Repository<Restaurant>
  const ownership = {
    restaurantIdOf: vi.fn().mockResolvedValue('r1'),
  } as unknown as RestaurantOwnershipService
  const service = new CustomMenuService(
    groups,
    options as unknown as Repository<CustomMenuOption>,
    restaurants,
    ownership,
  )
  vi.spyOn(service, 'findOwn').mockResolvedValue({} as never)
  return { service, options }
}

describe('CustomMenuService', () => {
  describe('listPublic', () => {
    it('agrupa las opciones por grupo, con el desayuno antes que el almuerzo y sin datos internos', async () => {
      const { service } = setup({
        rows: [
          option('a', lunchBase, 3000n),
          option('b', breakfastBase, 2500n),
          option('c', lunchBase, 2800n),
          option('d', lunchProtein, 8500n),
        ],
      })
      const groups = await service.listPublic('r1')
      expect(groups.map((g) => [g.group.id, g.options.map((o) => o.id)])).toEqual([
        [2, ['b']],
        [3, ['a', 'c']],
        [4, ['d']],
      ])
      expect(groups[1].options[0]).toEqual({
        id: 'a',
        name: 'Opción a',
        description: 'Desc',
        price: '3000',
      })
    })

    it('responde RESTAURANT_NOT_FOUND si el restaurante no es visible', async () => {
      const { service } = setup({ restaurantVisible: false })
      const { status, body } = await errorOf(service.listPublic('r9', 'LUNCH'))
      expect(status).toBe(404)
      expect(body.code).toBe('RESTAURANT_NOT_FOUND')
    })
  })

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
