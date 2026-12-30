import { HttpException } from '@nestjs/common'
import type { RestaurantImagesService } from './images/restaurant-images.service.js'
import type { DataSource, Repository } from 'typeorm'
import { AvailabilityService } from './availability/availability.service.js'
import type { Restaurant } from './entities/restaurant.entity.js'
import { NO_RATING } from './dto/rating.dto.js'
import type { RestaurantRatingsRepository } from './restaurant-ratings.repository.js'
import type { RestaurantServicesRepository } from './restaurant-services.repository.js'
import { RestaurantsService } from './restaurants.service.js'

const restaurant = {
  id: 'r1',
  ownerUserId: 'u1',
  slug: 'cocina-dona-maria',
  name: 'Cocina',
  description: '',
  publicSector: 'La Castellana',
  operationalAddress: 'Cra. 14 #12-31',
  latitude: '4.533900',
  longitude: '-75.681100',
  imageUrl: null,
  active: true,
  minNoticeMinutes: 35,
  maxScheduleDays: 7,
  capacityPerSlot: 18,
  serviceCommissionPct: '15.00',
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  city: { id: 'c1', name: 'Armenia', department: 'Quindío' },
} as unknown as Restaurant

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return { status: exception.getStatus(), body: exception.getResponse() as { code: string } }
}

function setup(found: Restaurant | null = restaurant) {
  const repo = {
    findOne: vi.fn().mockResolvedValue(found),
    update: vi.fn().mockResolvedValue(undefined),
  }
  const manager = { query: vi.fn().mockResolvedValue(found ? [{ id: found.id }] : []) }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const services = {
    findAll: vi.fn().mockResolvedValue([]),
    replace: vi.fn().mockResolvedValue(undefined),
    activeFor: vi.fn((ids: string[]) => Promise.resolve(new Map(ids.map((id) => [id, ['LUNCH']])))),
  } as unknown as RestaurantServicesRepository
  const ratings = {
    forRestaurant: vi.fn().mockResolvedValue(NO_RATING),
    forRestaurants: vi.fn().mockResolvedValue(new Map()),
  } as unknown as RestaurantRatingsRepository
  const images = {
    assertUsable: vi.fn().mockResolvedValue(undefined),
    resolveOne: vi.fn(<T>(item: T) => Promise.resolve(item)),
    resolveAll: vi.fn(<T>(items: T[]) => Promise.resolve(items)),
  }
  return {
    service: new RestaurantsService(
      repo as unknown as Repository<Restaurant>,
      dataSource,
      services,
      ratings,
      images as unknown as RestaurantImagesService,
    ),
    images,
    repo,
    dataSource,
    services,
    manager,
  }
}

describe('RestaurantsService', () => {
  it('el detalle público no expone dirección, coordenadas, comisión ni capacidad', async () => {
    const { service } = setup()
    const dto = await service.findPublicBySlug('cocina-dona-maria')
    expect(dto).not.toHaveProperty('operationalAddress')
    expect(dto).not.toHaveProperty('latitude')
    expect(dto).not.toHaveProperty('serviceCommissionPct')
    expect(dto).not.toHaveProperty('capacityPerSlot')
    expect(dto.city).toEqual({ id: 'c1', name: 'Armenia', department: 'Quindío' })
  })

  it('el perfil propio se busca por el dueño autenticado', async () => {
    const { service, repo } = setup()
    const profile = await service.getProfile('u1')
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { ownerUserId: 'u1' },
      relations: { city: true },
    })
    expect(profile).toMatchObject({
      operationalAddress: 'Cra. 14 #12-31',
      serviceCommissionPct: '15.00',
    })
  })

  it('sin restaurante asociado responde RESTAURANT_PROFILE_NOT_FOUND', async () => {
    const { service } = setup(null)
    expect((await errorOf(service.getProfile('u9'))).body.code).toBe('RESTAURANT_PROFILE_NOT_FOUND')
  })

  it('updateProfile solo escribe los campos enviados, sobre el restaurante propio', async () => {
    const { service, repo } = setup()
    await service.updateProfile('u1', { maxScheduleDays: 3, capacityPerSlot: null })
    expect(repo.update).toHaveBeenCalledWith(
      { id: 'r1' },
      { maxScheduleDays: 3, capacityPerSlot: null },
    )

    repo.update.mockClear()
    await service.updateProfile('u1', {})
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('updateProfile edita el perfil sin tocar el slug y valida la imagen del propio restaurante', async () => {
    const { service, repo, images } = setup()
    await service.updateProfile('u1', {
      name: 'Nuevo nombre',
      description: 'Otra',
      imageUrl: 'restaurants/r1/restaurant/x.jpg',
      publicSector: 'Norte',
      operationalAddress: 'Calle 1',
      latitude: 4.5,
      longitude: -75.6811234,
    })
    expect(images.assertUsable).toHaveBeenCalledWith('r1', 'restaurants/r1/restaurant/x.jpg')
    expect(repo.update).toHaveBeenCalledWith(
      { id: 'r1' },
      {
        name: 'Nuevo nombre',
        description: 'Otra',
        imageUrl: 'restaurants/r1/restaurant/x.jpg',
        publicSector: 'Norte',
        operationalAddress: 'Calle 1',
        latitude: '4.500000',
        longitude: '-75.681123',
      },
    )
  })

  it('updateProfile no escribe nada si la imagen no es válida', async () => {
    const { service, repo, images } = setup()
    images.assertUsable.mockRejectedValueOnce(new Error('INVALID_IMAGE'))
    await expect(service.updateProfile('u1', { name: 'X y Z', imageUrl: 'k' })).rejects.toThrow(
      'INVALID_IMAGE',
    )
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('replaceServices valida antes de abrir la transacción', async () => {
    const { service, dataSource } = setup()
    const { status, body } = await errorOf(
      service.replaceServices('u1', {
        services: [{ mealService: 'LUNCH', active: true, schedules: [] }],
      }),
    )
    expect(status).toBe(400)
    expect(body.code).toBe('INVALID_SCHEDULE')
    expect(dataSource.transaction).not.toHaveBeenCalled()
  })

  it('replaceServices bloquea el restaurante del dueño y reemplaza dentro de la transacción', async () => {
    const { service, services, manager } = setup()
    const dto = {
      services: [
        {
          mealService: 'LUNCH' as const,
          active: true,
          schedules: [{ weekday: 1, opensAt: '11:00', closesAt: '15:00' }],
        },
      ],
    }
    await service.replaceServices('u1', dto)
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), ['u1'])
    expect(services.replace).toHaveBeenCalledWith(manager, 'r1', dto.services)
  })
})

describe('AvailabilityService', () => {
  it('responde 404 si el restaurante no existe', async () => {
    const repo = { findOne: vi.fn().mockResolvedValue(null) } as unknown as Repository<Restaurant>
    const services = { findAll: vi.fn() } as unknown as RestaurantServicesRepository
    const availability = new AvailabilityService(repo, services)
    const { status, body } = await errorOf(availability.check('x', ['LUNCH'], new Date()))
    expect(status).toBe(404)
    expect(body.code).toBe('RESTAURANT_NOT_FOUND')
    expect(services.findAll).not.toHaveBeenCalled()
  })

  it('combina el estado del restaurante con sus servicios', async () => {
    const repo = {
      findOne: vi.fn().mockResolvedValue({ id: 'r1', active: true }),
    } as unknown as Repository<Restaurant>
    const services = {
      findAll: vi.fn().mockResolvedValue([
        {
          mealService: 'LUNCH',
          active: true,
          schedules: [{ weekday: 1, opensAt: '11:00', closesAt: '16:30' }],
        },
      ]),
    } as unknown as RestaurantServicesRepository
    const availability = new AvailabilityService(repo, services)
    const monday = new Date('2026-12-21T12:00:00-05:00')
    await expect(availability.check('r1', ['LUNCH'], monday)).resolves.toMatchObject({ ok: true })
    await expect(availability.check('r1', ['DINNER'], monday)).resolves.toMatchObject({
      reason: 'SERVICE_INACTIVE',
    })
  })
})
