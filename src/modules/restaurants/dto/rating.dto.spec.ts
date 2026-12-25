import { toRatingSummary } from './rating.dto.js'

describe('toRatingSummary', () => {
  it('sin reseñas visibles: "Nuevo"', () => {
    const empty = { foodRatingAvg: null, deliveryRatingAvg: null, reviewCount: 0 }
    expect(toRatingSummary(undefined)).toEqual(empty)
    expect(
      toRatingSummary({ food_rating_avg: null, delivery_rating_avg: null, review_count: '0' }),
    ).toEqual(empty)
  })

  it('convierte numeric y bigint de PostgreSQL a números', () => {
    expect(
      toRatingSummary({ food_rating_avg: '4.5', delivery_rating_avg: '5.0', review_count: '2' }),
    ).toEqual({ foodRatingAvg: 4.5, deliveryRatingAvg: 5, reviewCount: 2 })
  })
})
