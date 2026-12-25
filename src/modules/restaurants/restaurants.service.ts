import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import type { DataSource, Repository } from 'typeorm'
import type { Page } from '../../common/pagination/page.dto.js'
import {
  type ListRestaurantsQueryDto,
  PublicRestaurantDto,
  RestaurantProfileDto,
  type UpdateRestaurantRulesDto,
} from './dto/restaurant.dto.js'
import { NO_RATING } from './dto/rating.dto.js'
import type { ServicesResponseDto, UpdateServicesDto } from './dto/services.dto.js'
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
    const ratings = await this.ratings.forRestaurants(rows.map((row) => row.id))
    return {
      items: rows.map((row) =>
        PublicRestaurantDto.from(row as RestaurantWithCity, ratings.get(row.id) ?? NO_RATING),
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
    return PublicRestaurantDto.from(
      restaurant as RestaurantWithCity,
      await this.ratings.forRestaurant(restaurant.id),
    )
  }

  // ---- Restaurante autenticado (propiedad: owner_user_id = usuario) ----

  async getProfile(ownerUserId: string): Promise<RestaurantProfileDto> {
    const restaurant = await this.findOwned(ownerUserId)
    return RestaurantProfileDto.from(restaurant, await this.ratings.forRestaurant(restaurant.id))
  }

  async updateRules(
    ownerUserId: string,
    dto: UpdateRestaurantRulesDto,
  ): Promise<RestaurantProfileDto> {
    const restaurant = await this.findOwned(ownerUserId)
    const changes: Partial<Restaurant> = {}
    if (dto.minNoticeMinutes !== undefined) changes.minNoticeMinutes = dto.minNoticeMinutes
    if (dto.maxScheduleDays !== undefined) changes.maxScheduleDays = dto.maxScheduleDays
    if (dto.capacityPerSlot !== undefined) changes.capacityPerSlot = dto.capacityPerSlot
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

  private async findOwned(ownerUserId: string): Promise<RestaurantWithCity> {
    const restaurant = await this.restaurants.findOne({
      where: { ownerUserId },
      relations: { city: true },
    })
    if (!restaurant) throw RestaurantErrors.profileNotFound()
    return restaurant as RestaurantWithCity
  }
}
