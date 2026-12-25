import { ApiProperty } from '@nestjs/swagger'

/** Calificación derivada de las reseñas visibles (`v_restaurant_rating`); "Nuevo" si no hay. */
export class RatingSummaryDto {
  @ApiProperty({ type: Number, nullable: true, example: 4.5, description: 'Comida, 1 decimal' })
  foodRatingAvg: number | null

  @ApiProperty({ type: Number, nullable: true, example: 4.8, description: 'Entrega, 1 decimal' })
  deliveryRatingAvg: number | null

  @ApiProperty({ example: 12 }) reviewCount: number
}

export const NO_RATING: RatingSummaryDto = {
  foodRatingAvg: null,
  deliveryRatingAvg: null,
  reviewCount: 0,
}

/** Fila de `v_restaurant_rating` o de un agregado equivalente (numeric y bigint llegan como texto). */
export interface RatingRow {
  food_rating_avg: string | null
  delivery_rating_avg: string | null
  review_count: string | number
}

export function toRatingSummary(row: RatingRow | undefined): RatingSummaryDto {
  if (!row || Number(row.review_count) === 0) return { ...NO_RATING }
  return {
    foodRatingAvg: row.food_rating_avg === null ? null : Number(row.food_rating_avg),
    deliveryRatingAvg: row.delivery_rating_avg === null ? null : Number(row.delivery_rating_avg),
    reviewCount: Number(row.review_count),
  }
}
