import type { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { HttpException } from '@nestjs/common'
import type { DataSource, Repository } from 'typeorm'
import type { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import type { Product } from '../entities/product.entity.js'
import type { Promotion } from '../entities/promotion.entity.js'
import { normalizeSearch, ProductsService } from './products.service.js'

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

function setup(locked: Partial<Product> | null) {
  const builder = {
    setLock: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    getOne: vi.fn().mockResolvedValue(locked),
  }
  const manager = {
    createQueryBuilder: vi.fn().mockReturnValue(builder),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    insert: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const ownership = {
    restaurantIdOf: vi.fn().mockResolvedValue('r1'),
  } as unknown as RestaurantOwnershipService
  const service = new ProductsService(
    {} as Repository<Product>,
    {} as Repository<Promotion>,
    dataSource,
    ownership,
    images,
  )
  // La relectura final no es parte de lo que se prueba aquí.
  vi.spyOn(service, 'findOwn').mockResolvedValue({} as never)
  return { service, manager, builder, dataSource }
}

describe('ProductsService', () => {
  it('normaliza la búsqueda como el frontend', () => {
    expect(normalizeSearch('Chicharrón PAISA ñ')).toBe('chicharron paisa n')
  })

  it('exige los campos obligatorios al crear, con un detalle por campo', async () => {
    const { service, dataSource } = setup(null)
    const { status, body } = await errorOf(service.create('u1', { name: 'Solo nombre' }))
    expect(status).toBe(400)
    expect(body.details?.map((detail) => detail.field)).toEqual([
      'mealService',
      'productType',
      'price',
      'stock',
    ])
    expect(dataSource.transaction).not.toHaveBeenCalled()
  })

  it('la edición bloquea la fila del producto propio y solo cambia lo enviado', async () => {
    const { service, manager, builder } = setup({ id: 'p1' })
    await service.update('u1', 'p1', { stock: 4, soldOut: true })
    expect(builder.setLock).toHaveBeenCalledWith('pessimistic_write')
    expect(builder.where).toHaveBeenCalledWith(expect.any(String), {
      id: 'p1',
      restaurantId: 'r1',
    })
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'p1' },
      {
        stock: 4,
        soldOut: true,
      },
    )
    // Sin ingredientes ni alérgenos en el cuerpo, no se tocan.
    expect(manager.delete).not.toHaveBeenCalled()
  })

  it('un producto de otro restaurante es 404 y no se modifica', async () => {
    const { service, manager } = setup(null)
    const { status, body } = await errorOf(service.update('u1', 'p9', { soldOut: true }))
    expect([status, body.code]).toEqual([404, 'PRODUCT_NOT_FOUND'])
    expect(manager.update).not.toHaveBeenCalled()
  })

  it('reemplaza los ingredientes en orden y deduplica los alérgenos sin distinguir mayúsculas', async () => {
    const { service, manager } = setup({ id: 'p1' })
    manager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 1 }, { id: 2 }])
    await service.update('u1', 'p1', {
      ingredients: ['Arroz', 'Frijol'],
      allergens: ['Huevo', 'huevo', 'Gluten'],
    })
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), [
      { productId: 'p1', sortOrder: 1, name: 'Arroz' },
      { productId: 'p1', sortOrder: 2, name: 'Frijol' },
    ])
    expect(manager.query.mock.calls[0][1]).toEqual([['Huevo', 'Gluten']])
    expect(manager.insert).toHaveBeenLastCalledWith(expect.anything(), [
      { productId: 'p1', allergenId: 1 },
      { productId: 'p1', allergenId: 2 },
    ])
  })
})
