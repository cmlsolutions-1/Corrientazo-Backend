import type { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { HttpException } from '@nestjs/common'
import type { DataSource, Repository } from 'typeorm'
import type { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import type { CreatePromotionDto } from '../dto/promotion.dto.js'
import type { Promotion } from '../entities/promotion.entity.js'
import { PromotionsService } from './promotions.service.js'

/** Imágenes sin cambios: las URL firmadas se prueban en RestaurantImagesService y en e2e. */
const images = {
  assertUsable: vi.fn().mockResolvedValue(undefined),
  resolveOne: <T>(item: T) => Promise.resolve(item),
  resolveAll: <T>(items: T[]) => Promise.resolve(items),
} as unknown as RestaurantImagesService

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return {
    status: exception.getStatus(),
    body: exception.getResponse() as { code: string; details?: Array<{ field: string }> },
  }
}

function setup(
  product: Record<string, unknown> | null = {
    id: 'p1',
    price: 18000n,
    active: true,
    soldOut: false,
  },
) {
  const builder = {
    setLock: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    getOne: vi.fn().mockResolvedValue(product),
  }
  const manager = {
    createQueryBuilder: vi.fn().mockReturnValue(builder),
    existsBy: vi.fn().mockResolvedValue(false),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: 'promo-1' }] }),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const promotions = {
    findOne: vi.fn().mockResolvedValue({
      id: 'promo-1',
      productId: 'p1',
      name: 'X',
      promoPrice: 15000n,
      startsOn: '2026-12-24',
      endsOn: '2026-12-31',
      active: true,
      originalPrice: null,
      description: null,
      imageUrl: null,
      mealService: null,
    }),
  } as unknown as Repository<Promotion>
  const ownership = {
    restaurantIdOf: vi.fn().mockResolvedValue('r1'),
  } as unknown as RestaurantOwnershipService
  return { service: new PromotionsService(promotions, dataSource, ownership, images), manager }
}

const linked: CreatePromotionDto = {
  productId: 'p1',
  name: 'Bandeja del día',
  promoPrice: 15000,
  startsOn: '2026-12-24',
  endsOn: '2026-12-31',
}

describe('PromotionsService.create', () => {
  it('crea una promoción ligada sin copiar los datos del producto', async () => {
    const { service, manager } = setup()
    await service.create('u1', linked)
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), {
      restaurantId: 'r1',
      productId: 'p1',
      name: 'Bandeja del día',
      promoPrice: 15000n,
      startsOn: '2026-12-24',
      endsOn: '2026-12-31',
      active: true,
    })
  })

  it('rechaza en una ligada los campos que hereda del producto, antes de tocar la BD', async () => {
    const { service, manager } = setup()
    const { status, body } = await errorOf(
      service.create('u1', { ...linked, description: 'x', originalPrice: 20000 }),
    )
    expect(status).toBe(400)
    expect(body.details?.map((detail) => detail.field)).toEqual(['description', 'originalPrice'])
    expect(manager.insert).not.toHaveBeenCalled()
  })

  it('un producto ajeno o inexistente es 404', async () => {
    const { service } = setup(null)
    expect((await errorOf(service.create('u1', linked))).status).toBe(404)
  })

  it('no promociona productos ocultos o agotados', async () => {
    for (const state of [{ active: false }, { soldOut: true }]) {
      const { service } = setup({ id: 'p1', price: 18000n, active: true, soldOut: false, ...state })
      const { status, body } = await errorOf(service.create('u1', linked))
      expect([status, body.code]).toEqual([409, 'PRODUCT_NOT_PROMOTABLE'])
    }
  })

  it('el precio promocional debe ser menor que el del producto', async () => {
    const { service } = setup()
    const { status, body } = await errorOf(service.create('u1', { ...linked, promoPrice: 18000 }))
    expect([status, body.code]).toEqual([400, 'INVALID_PROMOTION'])
  })

  it('traduce la violación de uq_promotion_product (carrera) a 409', async () => {
    const { service, manager } = setup()
    manager.insert.mockRejectedValueOnce(
      Object.assign(new Error('dup'), {
        driverError: { code: '23505', constraint: 'uq_promotion_product' },
      }),
    )
    const { status, body } = await errorOf(service.create('u1', linked))
    expect([status, body.code]).toEqual([409, 'PROMOTION_ALREADY_EXISTS'])
  })

  it('una independiente exige descripción, servicio y precio original', async () => {
    const { service } = setup()
    const { productId: _ignored, ...standalone } = linked
    const { body } = await errorOf(service.create('u1', standalone))
    expect(body.details?.map((detail) => detail.field)).toEqual([
      'description',
      'mealService',
      'originalPrice',
    ])
  })
})
