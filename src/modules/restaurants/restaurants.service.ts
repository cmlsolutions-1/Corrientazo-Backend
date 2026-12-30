import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import type { DataSource, Repository } from 'typeorm'
import type { Page } from '../../common/pagination/page.dto.js'
import {
  type ListRestaurantsQueryDto,
  PublicRestaurantDto,
  RestaurantProfileDto,
  type UpdateRestaurantProfileDto,
} from './dto/restaurant.dto.js'
import type { ImageUploadDto, ImageUploadRequestDto } from './images/image.dto.js'
import { RestaurantImagesService } from './images/restaurant-images.service.js'
import { NO_RATING } from './dto/rating.dto.js'
import type { ServicesResponseDto, UpdateServicesDto } from './dto/services.dto.js'
import type { MealService } from './entities/restaurant-meal-service.entity.js'
import { Restaurant } from './entities/restaurant.entity.js'
import { RestaurantRatingsRepository } from './restaurant-ratings.repository.js'
import { RestaurantServicesRepository } from './restaurant-services.repository.js'
import { RestaurantErrors } from './restaurant.errors.js'
import { findScheduleIssues } from './schedule-rules.js'

type RestaurantWithCity = Restaurant & { city: NonNullable<Restaurant['city']> }

@Injectable()
export class RestaurantsService {
  constructor(
    @InjectRepository(Restaurant) private readonly restaurants: Repository<Restaurant>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly services: RestaurantServicesRepository,
    private readonly ratings: RestaurantRatingsRepository,
    private readonly images: RestaurantImagesService,
  ) {}

  // ---- Catálogo público ----

  /** Restaurantes activos de ciudades activas, por nombre. */
  async listPublic(query: ListRestaurantsQueryDto): Promise<Page<PublicRestaurantDto>> {
    const builder = this.restaurants
      .createQueryBuilder('r')
      .innerJoinAndSelect('r.city', 'c')
      .where('r.active')
      .andWhere('c.active')
      .orderBy('r.name', 'ASC')
      .addOrderBy('r.id', 'ASC')
      // Join muchos-a-uno: offset/limit en SQL es seguro (no hay filas duplicadas).
      .offset(query.offset)
      .limit(query.limit)
    if (query.cityId) builder.andWhere('r.cityId = :cityId', { cityId: query.cityId })
    const [rows, total] = await builder.getManyAndCount()
    const ids = rows.map((row) => row.id)
    const [ratings, active] = await Promise.all([
      this.ratings.forRestaurants(ids),
      this.services.activeFor(ids),
    ])
    return {
      items: await this.images.resolveAll(
        rows.map((row) =>
          PublicRestaurantDto.from(
            row as RestaurantWithCity,
            ratings.get(row.id) ?? NO_RATING,
            active.get(row.id) ?? [],
          ),
        ),
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  /**
   * Detalle por slug. Incluye los suspendidos (con `active: false`), como la página
   * `/restaurante/:slug` del frontend, que los muestra como "Restaurante cerrado".
   */
  async findPublicBySlug(slug: string): Promise<PublicRestaurantDto> {
    const restaurant = await this.restaurants.findOne({
      where: { slug },
      relations: { city: true },
    })
    if (!restaurant) throw RestaurantErrors.notFound()
    return this.images.resolveOne(
      PublicRestaurantDto.from(
        restaurant as RestaurantWithCity,
        await this.ratings.forRestaurant(restaurant.id),
        await this.activeServices(restaurant.id),
      ),
    )
  }

  // ---- Restaurante autenticado (propiedad: owner_user_id = usuario) ----

  async getProfile(ownerUserId: string): Promise<RestaurantProfileDto> {
    const restaurant = await this.findOwned(ownerUserId)
    return this.images.resolveOne(
      RestaurantProfileDto.from(
        restaurant,
        await this.ratings.forRestaurant(restaurant.id),
        await this.activeServices(restaurant.id),
      ),
    )
  }

  /** URL firmada para subir una imagen del restaurante, de un producto o de una promoción. */
  async imageUpload(ownerUserId: string, dto: ImageUploadRequestDto): Promise<ImageUploadDto> {
    const restaurant = await this.findOwned(ownerUserId)
    return this.images.uploadUrl(restaurant.id, dto)
  }

  /** Perfil y reglas de programación. Solo cambia lo enviado; el slug no cambia (D-30). */
  async updateProfile(
    ownerUserId: string,
    dto: UpdateRestaurantProfileDto,
  ): Promise<RestaurantProfileDto> {
    const restaurant = await this.findOwned(ownerUserId)
    await this.images.assertUsable(restaurant.id, dto.imageUrl)
    const changes: Partial<Restaurant> = {}
    if (dto.minNoticeMinutes !== undefined) changes.minNoticeMinutes = dto.minNoticeMinutes
    if (dto.maxScheduleDays !== undefined) changes.maxScheduleDays = dto.maxScheduleDays
    if (dto.capacityPerSlot !== undefined) changes.capacityPerSlot = dto.capacityPerSlot
    if (dto.name !== undefined) changes.name = dto.name
    if (dto.description !== undefined) changes.description = dto.description
    if (dto.imageUrl !== undefined) changes.imageUrl = dto.imageUrl
    if (dto.publicSector !== undefined) changes.publicSector = dto.publicSector
    if (dto.operationalAddress !== undefined) changes.operationalAddress = dto.operationalAddress
    if (dto.latitude !== undefined && dto.longitude !== undefined) {
      changes.latitude = dto.latitude.toFixed(6)
      changes.longitude = dto.longitude.toFixed(6)
    }
    if (Object.keys(changes).length) {
      await this.restaurants.update({ id: restaurant.id }, changes)
    }
    return this.getProfile(ownerUserId)
  }

  async getServices(ownerUserId: string): Promise<ServicesResponseDto> {
    const restaurant = await this.findOwned(ownerUserId)
    return { services: await this.services.findAll(restaurant.id) }
  }

  async replaceServices(ownerUserId: string, dto: UpdateServicesDto): Promise<ServicesResponseDto> {
    const issues = findScheduleIssues(dto.services)
    if (issues.length) throw RestaurantErrors.invalidSchedule(issues)

    const restaurantId = await this.dataSource.transaction(async (manager) => {
      // Bloquea el restaurante: dos guardados simultáneos se aplican uno detrás del otro.
      const [row] = await manager.query<Array<{ id: string }>>(
        'SELECT id FROM restaurant WHERE owner_user_id = $1 FOR UPDATE',
        [ownerUserId],
      )
      if (!row) throw RestaurantErrors.profileNotFound()
      await this.services.replace(manager, row.id, dto.services)
      return row.id
    })
    return { services: await this.services.findAll(restaurantId) }
  }

  private async activeServices(restaurantId: string): Promise<MealService[]> {
    return (await this.services.activeFor([restaurantId])).get(restaurantId) ?? []
  }

  private async findOwned(ownerUserId: string): Promise<RestaurantWithCity> {
    const restaurant = await this.restaurants.findOne({
      where: { ownerUserId },
      relations: { city: true },
    })
    if (!restaurant) throw RestaurantErrors.profileNotFound()
    return restaurant as RestaurantWithCity
  }
}
