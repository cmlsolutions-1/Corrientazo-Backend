import { HttpException } from '@nestjs/common'
import type { EventEmitter2 } from '@nestjs/event-emitter'
import { QueryFailedError, type DataSource, type Repository } from 'typeorm'
import { StorageUnavailableError } from '../../common/storage/object-storage.js'
import type { Product } from '../catalog/entities/product.entity.js'
import type { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import type { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import type { CreateReviewDto } from './dto/review.dto.js'
import { ReviewPhoto } from './entities/review-photo.entity.js'
import type { Review } from './entities/review.entity.js'
import type { ReviewPresenter } from './review.presenter.js'
import { ReviewsService } from './reviews.service.js'

const USER = '8f2b6c1e-4d3a-4b5c-9e7f-0a1b2c3d4e5f'
const OTHER = '11111111-2222-4333-8444-555555555555'
const KEY = (n: number, ext = 'jpg', user = USER) =>
  `reviews/${user}/aaaaaaaa-bbbb-4ccc-8ddd-00000000000${n}.${ext}`

const dto = (photoKeys?: string[]): CreateReviewDto => ({
  foodRating: 5,
  deliveryRating: 4,
  comment: 'Muy rico',
  recommendations: null,
  photoKeys,
})

function setup(order: Partial<CustomerOrder> | null = { customerId: USER, status: 'DELIVERED' }) {
  const manager = {
    create: vi.fn((_entity: unknown, values: object) => values),
    save: vi.fn((values: object) => Promise.resolve({ ...values, id: 'rv1' })),
    insert: vi.fn().mockResolvedValue(undefined),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const reviews = {
    existsBy: vi.fn().mockResolvedValue(false),
    findOneOrFail: vi.fn().mockResolvedValue({ id: 'rv1', order: {} }),
  }
  const photos = { find: vi.fn().mockResolvedValue([]) }
  const orders = { findOneBy: vi.fn().mockResolvedValue(order) }
  const storage = {
    stat: vi.fn().mockResolvedValue({ contentType: 'image/jpeg', sizeBytes: 2048 }),
    presignUpload: vi.fn(),
    presignDownload: vi.fn(),
    readPrefix: vi.fn().mockResolvedValue(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])),
  }
  const events = { emit: vi.fn() }
  const presenter = { toOwn: vi.fn().mockResolvedValue({ id: 'rv1' }) }
  const service = new ReviewsService(
    dataSource,
    reviews as unknown as Repository<Review>,
    photos as unknown as Repository<ReviewPhoto>,
    orders as unknown as Repository<CustomerOrder>,
    {} as Repository<Restaurant>,
    {} as Repository<Product>,
    storage,
    presenter as unknown as ReviewPresenter,
    events as unknown as EventEmitter2,
  )
  return { service, manager, reviews, photos, storage, events }
}

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return {
    status: exception.getStatus(),
    body: exception.getResponse() as { code: string; details?: unknown },
  }
}

describe('ReviewsService.create', () => {
  it('guarda la reseña y sus fotos en orden, con el tipo y tamaño reales', async () => {
    const { service, manager } = setup()
    await service.create(USER, 'o1', dto([KEY(1), KEY(2)]))
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'o1', foodRating: 5, deliveryRating: 4 }),
    )
    expect(manager.insert).toHaveBeenCalledWith(ReviewPhoto, [
      {
        reviewId: 'rv1',
        sortOrder: 1,
        storageKey: KEY(1),
        contentType: 'image/jpeg',
        sizeBytes: 2048,
      },
      {
        reviewId: 'rv1',
        sortOrder: 2,
        storageKey: KEY(2),
        contentType: 'image/jpeg',
        sizeBytes: 2048,
      },
    ])
  })

  it('pedido de otro cliente o inexistente: 404', async () => {
    expect(
      (
        await errorOf(
          setup({ customerId: OTHER, status: 'DELIVERED' }).service.create(USER, 'o1', dto()),
        )
      ).status,
    ).toBe(404)
    expect((await errorOf(setup(null).service.create(USER, 'o1', dto()))).body.code).toBe(
      'ORDER_NOT_FOUND',
    )
  })

  it('pedido no entregado: 409 ORDER_NOT_REVIEWABLE', async () => {
    const { service } = setup({ customerId: USER, status: 'ON_THE_WAY' })
    const { status, body } = await errorOf(service.create(USER, 'o1', dto()))
    expect([status, body.code]).toEqual([409, 'ORDER_NOT_REVIEWABLE'])
  })

  it('ya reseñado: 409 sin tocar el almacenamiento', async () => {
    const { service, reviews, storage } = setup()
    reviews.existsBy.mockResolvedValue(true)
    const { status, body } = await errorOf(service.create(USER, 'o1', dto([KEY(1)])))
    expect([status, body.code]).toEqual([409, 'REVIEW_ALREADY_EXISTS'])
    expect(storage.stat).not.toHaveBeenCalled()
  })

  it('la carrera de dos reseñas la resuelve uq_review_order: 409', async () => {
    const { service, manager } = setup()
    const violation = new QueryFailedError(
      'INSERT',
      [],
      Object.assign(new Error('dup'), {
        code: '23505',
        constraint: 'uq_review_order',
      }),
    )
    manager.save.mockRejectedValue(violation)
    expect((await errorOf(service.create(USER, 'o1', dto()))).body.code).toBe(
      'REVIEW_ALREADY_EXISTS',
    )
  })

  it('rechaza fotos ajenas, sin subir, de otro tipo o ya usadas (422 con el detalle)', async () => {
    const { service, storage, photos, manager } = setup()
    photos.find.mockResolvedValue([{ storageKey: KEY(4) }])
    // KEY(2) no se subió; KEY(3) se firmó como PNG pero quedó guardada como JPEG.
    storage.stat.mockImplementation((key: string) =>
      Promise.resolve(key === KEY(2) ? null : { contentType: 'image/jpeg', sizeBytes: 10 }),
    )
    const { status, body } = await errorOf(
      service.create(USER, 'o1', dto([KEY(1, 'jpg', OTHER), KEY(2), KEY(3, 'png'), KEY(4)])),
    )
    expect([status, body.code]).toEqual([422, 'INVALID_REVIEW_PHOTO'])
    expect(body.details).toEqual({
      photos: [
        { index: 0, reason: 'NOT_OWNED' },
        { index: 1, reason: 'NOT_UPLOADED' },
        { index: 2, reason: 'INVALID_TYPE' },
        { index: 3, reason: 'ALREADY_USED' },
      ],
    })
    expect(manager.save).not.toHaveBeenCalled()
  })

  it('rechaza un archivo cuyo contenido no es la imagen firmada (texto como JPEG)', async () => {
    const { service, storage, manager } = setup()
    storage.readPrefix.mockResolvedValue(new TextEncoder().encode('no soy una imagen'))
    const { status, body } = await errorOf(service.create(USER, 'o1', dto([KEY(1)])))
    expect([status, body.code]).toEqual([422, 'INVALID_REVIEW_PHOTO'])
    expect(body.details).toEqual({ photos: [{ index: 0, reason: 'INVALID_CONTENT' }] })
    expect(manager.save).not.toHaveBeenCalled()
  })

  it('una reseña nueva avisa al restaurante después de guardarla (D-26)', async () => {
    const { service, events } = setup({ customerId: USER, status: 'DELIVERED', restaurantId: 'r1' })
    await service.create(USER, 'o1', dto())
    expect(events.emit).toHaveBeenCalledWith(
      'review.created',
      expect.objectContaining({
        reviewId: 'rv1',
        orderId: 'o1',
        restaurantId: 'r1',
        foodRating: 5,
      }),
    )
  })

  it('almacenamiento caído: 503 STORAGE_UNAVAILABLE', async () => {
    const { service, storage } = setup()
    storage.stat.mockRejectedValue(new StorageUnavailableError(new Error('ECONNREFUSED')))
    const { status, body } = await errorOf(service.create(USER, 'o1', dto([KEY(1)])))
    expect([status, body.code]).toEqual([503, 'STORAGE_UNAVAILABLE'])
  })
})

describe('ReviewsService.photoUpload', () => {
  it('firma una clave nueva bajo el prefijo del cliente', async () => {
    const { service, storage } = setup()
    storage.presignUpload.mockResolvedValue({
      url: 'http://minio/x',
      method: 'PUT',
      headers: { 'Content-Type': 'image/png', 'Content-Length': '100' },
      expiresAt: new Date('2026-12-24T12:05:00Z'),
    })
    const upload = await service.photoUpload(USER, { contentType: 'image/png', sizeBytes: 100 })
    expect(upload.key).toMatch(new RegExp(`^reviews/${USER}/[0-9a-f-]{36}\\.png$`))
    expect(storage.presignUpload).toHaveBeenCalledWith(upload.key, 'image/png', 100)
    expect(upload.expiresAt).toBe('2026-12-24T12:05:00.000Z')
  })
})
