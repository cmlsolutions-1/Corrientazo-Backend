import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { Restaurant } from './entities/restaurant.entity.js'
import { RestaurantErrors } from './restaurant.errors.js'

/**
 * Resuelve el restaurante del usuario autenticado (`owner_user_id`, decisión 1). Todo recurso de
 * `/restaurant/me/...` se filtra después por ese id: un id ajeno responde 404, no 403, para no
 * revelar que existe.
 */
@Injectable()
export class RestaurantOwnershipService {
  constructor(@InjectRepository(Restaurant) private readonly restaurants: Repository<Restaurant>) {}

  async restaurantIdOf(ownerUserId: string): Promise<string> {
    const restaurant = await this.restaurants.findOne({
      where: { ownerUserId },
      select: { id: true },
    })
    if (!restaurant) throw RestaurantErrors.profileNotFound()
    return restaurant.id
  }
}
