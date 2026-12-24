import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import type { MealService } from '../entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../entities/restaurant.entity.js'
import { RestaurantServicesRepository } from '../restaurant-services.repository.js'
import { RestaurantErrors } from '../restaurant.errors.js'
import { type AvailabilityResult, checkAvailability } from './availability.js'

/**
 * Disponibilidad horaria de un restaurante. Lo usan el catálogo ("Disponible ahora / Fuera de
 * horario") y, en la Fase 5, el checkout.
 */
@Injectable()
export class AvailabilityService {
  constructor(
    @InjectRepository(Restaurant) private readonly restaurants: Repository<Restaurant>,
    private readonly services: RestaurantServicesRepository,
  ) {}

  async check(
    restaurantId: string,
    mealServices: readonly MealService[],
    at: Date,
  ): Promise<AvailabilityResult> {
    const restaurant = await this.restaurants.findOne({
      where: { id: restaurantId },
      select: { id: true, active: true },
    })
    if (!restaurant) throw RestaurantErrors.notFound()
    const services = await this.services.findAll(restaurantId)
    return checkAvailability({ restaurantActive: restaurant.active, services }, mealServices, at)
  }
}
