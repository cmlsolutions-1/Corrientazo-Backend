import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import { type RatingRow, type RatingSummaryDto, toRatingSummary } from './dto/rating.dto.js'

/** Lee `v_restaurant_rating` (la calificación no se almacena en `restaurant`). */
@Injectable()
export class RestaurantRatingsRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Una sola consulta para toda la página: sin N+1. */
  async forRestaurants(ids: readonly string[]): Promise<Map<string, RatingSummaryDto>> {
    if (!ids.length) return new Map()
    const rows = await this.dataSource.query<(RatingRow & { restaurant_id: string })[]>(
      `SELECT restaurant_id, food_rating_avg, delivery_rating_avg, review_count
       FROM v_restaurant_rating WHERE restaurant_id = ANY($1::uuid[])`,
      [ids],
    )
    const byId = new Map(rows.map((row) => [row.restaurant_id, row]))
    return new Map(ids.map((id) => [id, toRatingSummary(byId.get(id))]))
  }

  async forRestaurant(id: string): Promise<RatingSummaryDto> {
    return (await this.forRestaurants([id])).get(id) ?? toRatingSummary(undefined)
  }
}
