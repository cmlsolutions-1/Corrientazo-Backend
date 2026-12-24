import { isPromotionCurrent, unitPriceFor } from './pricing.js'

const promo = (overrides = {}) => ({
  active: true,
  startsOn: '2026-12-20',
  endsOn: '2026-12-24',
  promoPrice: 15000n,
  ...overrides,
})
const bogota = (local: string) => new Date(`${local}-05:00`)
const product = { price: 18000n }

describe('isPromotionCurrent', () => {
  it('es inclusiva en el primer y el último día (como el frontend)', () => {
    expect(isPromotionCurrent(promo(), bogota('2026-12-20T00:00'))).toBe(true)
    expect(isPromotionCurrent(promo(), bogota('2026-12-24T23:59'))).toBe(true)
    expect(isPromotionCurrent(promo(), bogota('2026-12-19T23:59'))).toBe(false)
    expect(isPromotionCurrent(promo(), bogota('2026-12-25T00:00'))).toBe(false)
  })

  it('usa la fecha de Bogotá, no la de UTC', () => {
    // 24 dic 21:00 en Bogotá = 25 dic 02:00 UTC: sigue vigente (el frontend la daría por vencida).
    expect(isPromotionCurrent(promo(), new Date('2026-12-25T02:00:00Z'))).toBe(true)
    // 20 dic 03:00 UTC = 19 dic 22:00 en Bogotá: aún no empieza.
    expect(isPromotionCurrent(promo(), new Date('2026-12-20T03:00:00Z'))).toBe(false)
  })

  it('una promoción pausada no está vigente', () => {
    expect(isPromotionCurrent(promo({ active: false }), bogota('2026-12-22T12:00'))).toBe(false)
  })

  it('una promoción de un solo día', () => {
    const oneDay = promo({ startsOn: '2026-12-22', endsOn: '2026-12-22' })
    expect(isPromotionCurrent(oneDay, bogota('2026-12-22T08:00'))).toBe(true)
    expect(isPromotionCurrent(oneDay, bogota('2026-12-23T08:00'))).toBe(false)
  })
})

describe('unitPriceFor', () => {
  const noon = bogota('2026-12-22T12:00')

  it('usa el precio promocional si la promoción está vigente', () => {
    expect(unitPriceFor(product, promo(), noon)).toBe(15000n)
  })

  it('usa el precio base sin promoción, pausada o fuera de vigencia', () => {
    expect(unitPriceFor(product, null, noon)).toBe(18000n)
    expect(unitPriceFor(product, promo({ active: false }), noon)).toBe(18000n)
    expect(unitPriceFor(product, promo(), bogota('2026-12-26T12:00'))).toBe(18000n)
  })

  it('nunca cobra más que el precio base', () => {
    expect(unitPriceFor({ price: 14000n }, promo(), noon)).toBe(14000n)
    expect(unitPriceFor({ price: 15000n }, promo(), noon)).toBe(15000n)
  })
})
