import type { Product } from '../../catalog/entities/product.entity.js'
import type { Promotion } from '../../catalog/entities/promotion.entity.js'
import {
  evaluateLine,
  type LineOption,
  type LineRestaurant,
  type LoadedLine,
} from './cart-lines.js'

const NOW = new Date('2026-12-24T12:00:00-05:00')
const restaurant = {
  id: 'r1',
  name: 'Cocina de Doña María',
  active: true,
  city: { active: true },
} as unknown as LineRestaurant
const product = {
  id: 'p1',
  price: 18000n,
  active: true,
  soldOut: false,
  stock: 5,
  mealService: 'LUNCH',
} as unknown as Product
const promotion = {
  id: 'promo',
  productId: null,
  promoPrice: 15900n,
  mealService: 'LUNCH',
  active: true,
  startsOn: '2026-01-01',
  endsOn: '2027-12-31',
} as unknown as Promotion
const option = (overrides: Partial<LineOption> = {}) =>
  ({
    id: 'o1',
    restaurantId: 'r1',
    active: true,
    price: 2500n,
    optionGroup: { mealService: 'BREAKFAST' },
    ...overrides,
  }) as unknown as LineOption

const line = (overrides: Partial<LoadedLine>): LoadedLine => ({
  itemType: 'PRODUCT',
  quantity: 1,
  mealService: null,
  restaurant,
  product,
  promotion: null,
  options: [],
  productPrice: 15000n,
  ...overrides,
})

describe('evaluateLine', () => {
  it('un producto usa el precio vigente de PricingService', () => {
    expect(evaluateLine(line({}), NOW)).toEqual({
      mealService: 'LUNCH',
      currentUnitPrice: 15000n,
      appliedPromotionId: null,
      issue: null,
    })
  })

  it.each([
    [{ product: { ...product, active: false } }, 'PRODUCT_HIDDEN'],
    [{ product: { ...product, soldOut: true } }, 'PRODUCT_SOLD_OUT'],
    [{ quantity: 6 }, 'INSUFFICIENT_STOCK'],
    [{ product: { ...product, stock: 0 } }, 'INSUFFICIENT_STOCK'],
    [{ restaurant: { ...restaurant, active: false } }, 'RESTAURANT_CLOSED'],
    [{ restaurant: { ...restaurant, city: { active: false } } }, 'RESTAURANT_CLOSED'],
  ] as Array<[Partial<LoadedLine>, string]>)('marca la línea (%#) como %s', (overrides, code) => {
    expect(evaluateLine(line(overrides), NOW).issue?.code).toBe(code)
  })

  it('cantidad igual al inventario es válida', () => {
    expect(evaluateLine(line({ quantity: 5 }), NOW).issue).toBeNull()
  })

  it('una promoción independiente vale su precio promocional mientras está vigente', () => {
    const base = line({ itemType: 'PROMOTION', product: null, promotion, productPrice: null })
    expect(evaluateLine(base, NOW)).toEqual({
      mealService: 'LUNCH',
      currentUnitPrice: 15900n,
      appliedPromotionId: promotion.id,
      issue: null,
    })
    const paused = { ...base, promotion: { ...promotion, active: false } as Promotion }
    expect(evaluateLine(paused, NOW).issue?.code).toBe('PROMOTION_UNAVAILABLE')
    const expired = { ...base, promotion: { ...promotion, endsOn: '2026-12-23' } }
    expect(evaluateLine(expired, NOW).issue?.code).toBe('PROMOTION_UNAVAILABLE')
  })

  it('una comida al gusto suma sus opciones y se marca si alguna deja de servir', () => {
    const custom = line({
      itemType: 'CUSTOM_MEAL',
      mealService: 'BREAKFAST',
      product: null,
      productPrice: null,
      options: [option(), option({ id: 'o2', price: 6500n })],
    })
    expect(evaluateLine(custom, NOW)).toEqual({
      mealService: 'BREAKFAST',
      currentUnitPrice: 9000n,
      appliedPromotionId: null,
      issue: null,
    })
    for (const broken of [
      [option({ active: false })],
      [option({ optionGroup: { mealService: 'LUNCH' } as LineOption['optionGroup'] })],
      [],
    ]) {
      expect(evaluateLine({ ...custom, options: broken }, NOW).issue?.code).toBe(
        'OPTION_UNAVAILABLE',
      )
    }
  })
})
