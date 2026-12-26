import type { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { HttpException } from '@nestjs/common'
import type { DataSource, Repository } from 'typeorm'
import type { PricingService } from '../../catalog/pricing/pricing.service.js'
import type { AvailabilityService } from '../../restaurants/availability/availability.service.js'
import type { CartItem } from '../entities/cart-item.entity.js'
import { CartService } from './cart.service.js'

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
    body: exception.getResponse() as {
      code: string
      details?: Array<{ field: string; messages: string[] }>
    },
  }
}

const restaurant = { id: 'r1', name: 'Cocina', active: true, city: { active: true } }

function setup({
  product = {
    id: 'p1',
    restaurantId: 'r1',
    price: 18000n,
    stock: 5,
    soldOut: false,
    active: true,
    allowsScheduling: true,
    mealService: 'LUNCH',
    restaurant,
  },
  availability = { ok: true, reason: 'AVAILABLE', message: 'Horario compatible' },
  options = [] as unknown[],
}: {
  product?: Record<string, unknown> | null
  availability?: { ok: boolean; reason: string; message: string }
  options?: unknown[]
} = {}) {
  const manager = {
    query: vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'cart-1' }]),
    findOne: vi.fn().mockResolvedValue(product ?? restaurant),
    findOneBy: vi.fn().mockResolvedValue(null),
    find: vi.fn().mockResolvedValue(options),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: 'item-1' }] }),
    update: vi.fn().mockResolvedValue(undefined),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const pricing = {
    currentUnitPrice: vi.fn().mockResolvedValue(15000n),
    currentPricing: vi.fn().mockResolvedValue(new Map()),
  } as unknown as PricingService
  const availabilityService = {
    check: vi.fn().mockResolvedValue(availability),
  } as unknown as AvailabilityService
  const service = new CartService(
    { manager: { find: vi.fn().mockResolvedValue([]) } } as unknown as Repository<CartItem>,
    dataSource,
    pricing,
    availabilityService,
    images,
  )
  return { service, manager, dataSource }
}

describe('CartService.addItem', () => {
  it('exige los campos de su tipo y rechaza los de otro, sin abrir transacción', async () => {
    const { service, dataSource } = setup()
    const { status, body } = await errorOf(
      service.addItem('u1', {
        type: 'PRODUCT',
        promotionId: 'x',
        optionIds: ['o1'],
      }),
    )
    expect(status).toBe(400)
    expect(body.details?.map((detail) => detail.field)).toEqual([
      'productId',
      'promotionId',
      'optionIds',
    ])
    expect(dataSource.transaction).not.toHaveBeenCalled()
  })

  it('guarda el precio calculado por el servidor (con la promoción vigente)', async () => {
    const { service, manager } = setup()
    await service.addItem('u1', { type: 'PRODUCT', productId: 'p1', quantity: 2 })
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), {
      cartId: 'cart-1',
      itemType: 'PRODUCT',
      productId: 'p1',
      quantity: 2,
      unitPrice: 15000n,
      note: '',
    })
  })

  it('suma la cantidad si el producto ya está en el carrito y refresca el precio', async () => {
    const { service, manager } = setup()
    manager.findOneBy.mockResolvedValueOnce({ id: 'item-9', quantity: 3 })
    await service.addItem('u1', { type: 'PRODUCT', productId: 'p1' })
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'item-9' },
      {
        quantity: 4,
        unitPrice: 15000n,
      },
    )
    expect(manager.insert).not.toHaveBeenCalled()
  })

  it.each([
    [{ soldOut: true }, 409, 'PRODUCT_SOLD_OUT'],
    [{ stock: 0 }, 409, 'PRODUCT_SOLD_OUT'],
    [{ restaurant: { ...restaurant, active: false } }, 409, 'RESTAURANT_CLOSED'],
  ])('rechaza el producto %o', async (overrides, status, code) => {
    const { service } = setup({
      product: {
        id: 'p1',
        restaurantId: 'r1',
        price: 18000n,
        stock: 5,
        soldOut: false,
        active: true,
        allowsScheduling: true,
        mealService: 'LUNCH',
        restaurant,
        ...overrides,
      },
    })
    const error = await errorOf(service.addItem('u1', { type: 'PRODUCT', productId: 'p1' }))
    expect([error.status, error.body.code]).toEqual([status, code])
  })

  it('rechaza más unidades de las disponibles', async () => {
    const { service } = setup()
    const error = await errorOf(
      service.addItem('u1', { type: 'PRODUCT', productId: 'p1', quantity: 6 }),
    )
    expect(error.body.code).toBe('INSUFFICIENT_STOCK')
  })

  it('fuera de horario se acepta si se puede programar; si el servicio está inactivo, no', async () => {
    const outOfHours = setup({
      availability: { ok: false, reason: 'OUT_OF_HOURS', message: 'Fuera de horario' },
    })
    await outOfHours.service.addItem('u1', { type: 'PRODUCT', productId: 'p1' })
    expect(outOfHours.manager.insert).toHaveBeenCalled()

    const inactive = setup({
      availability: { ok: false, reason: 'SERVICE_INACTIVE', message: 'No despacha' },
    })
    const error = await errorOf(
      inactive.service.addItem('u1', { type: 'PRODUCT', productId: 'p1' }),
    )
    expect(error.body.code).toBe('PRODUCT_NOT_AVAILABLE')
  })

  it('una comida al gusto exige opciones activas del restaurante y del servicio', async () => {
    const { service, manager } = setup({
      product: null,
      options: [
        {
          id: 'o1',
          name: 'Arepa',
          active: true,
          price: 2500n,
          optionGroup: { mealService: 'BREAKFAST' },
        },
        {
          id: 'o2',
          name: 'Arroz',
          active: true,
          price: 3000n,
          optionGroup: { mealService: 'LUNCH' },
        },
        {
          id: 'o3',
          name: 'Chocolate',
          active: false,
          price: 3500n,
          optionGroup: { mealService: 'BREAKFAST' },
        },
      ],
    })
    manager.findOne.mockResolvedValue(restaurant)
    const error = await errorOf(
      service.addItem('u1', {
        type: 'CUSTOM_MEAL',
        restaurantId: 'r1',
        mealService: 'BREAKFAST',
        optionIds: ['o1', 'o2', 'o3', 'o4'],
      }),
    )
    expect(error.body.code).toBe('INVALID_CUSTOM_MEAL')
    expect(error.body.details?.[0].messages).toEqual([
      '"Arroz" no es una opción de desayuno.',
      '"Chocolate" no está disponible.',
      'La opción o4 no existe en este restaurante.',
    ])
    expect(manager.insert).not.toHaveBeenCalled()
  })

  it('el precio de la comida al gusto es la suma de sus opciones', async () => {
    const { service, manager } = setup({
      product: null,
      options: [
        {
          id: 'o1',
          name: 'Arepa',
          active: true,
          price: 2500n,
          optionGroup: { mealService: 'BREAKFAST' },
        },
        {
          id: 'o3',
          name: 'Huevos',
          active: true,
          price: 6500n,
          optionGroup: { mealService: 'BREAKFAST' },
        },
      ],
    })
    manager.findOne.mockResolvedValue(restaurant)
    await service.addItem('u1', {
      type: 'CUSTOM_MEAL',
      restaurantId: 'r1',
      mealService: 'BREAKFAST',
      optionIds: ['o1', 'o3'],
    })
    expect(manager.insert).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ itemType: 'CUSTOM_MEAL', unitPrice: 9000n, quantity: 1 }),
    )
    expect(manager.insert).toHaveBeenNthCalledWith(2, expect.anything(), [
      { cartItemId: 'item-1', customMenuOptionId: 'o1' },
      { cartItemId: 'item-1', customMenuOptionId: 'o3' },
    ])
  })
})
