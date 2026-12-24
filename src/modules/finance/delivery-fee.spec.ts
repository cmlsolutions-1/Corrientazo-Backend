import { deliveryFeeFor, tiersForCity } from './delivery-fee.js'

// config.rates del frontend = datos de referencia de schema.sql §14.
const RATES = [
  { maxKm: 6, fee: 6000n },
  { maxKm: 2, fee: 4000n },
  { maxKm: 10, fee: 8000n },
  { maxKm: 4, fee: 5000n },
  { maxKm: 8, fee: 7000n },
]

describe('deliveryFeeFor (igual que el frontend)', () => {
  it.each([
    [0, 4000n],
    [1.8, 4000n],
    [2, 4000n],
    [2.01, 5000n],
    [3.2, 5000n],
    [4, 5000n],
    [4.01, 6000n],
    [6, 6000n],
    [6.01, 7000n],
    [8, 7000n],
    [8.01, 8000n],
    [10, 8000n],
  ])('%s km → %s (el límite del tramo está incluido; los tramos se ordenan)', (km, fee) => {
    expect(deliveryFeeFor(km, RATES)).toBe(fee)
  })

  it('más allá del último tramo está fuera de cobertura', () => {
    expect(deliveryFeeFor(10.01, RATES)).toBeNull()
    expect(deliveryFeeFor(5, [])).toBeNull()
  })
})

describe('tiersForCity', () => {
  const tiers = [
    { cityId: null, maxKm: 2 },
    { cityId: 'armenia', maxKm: 3 },
  ]
  it('usa solo los tramos de la ciudad si los tiene; si no, los globales', () => {
    expect(tiersForCity(tiers, 'armenia')).toEqual([{ cityId: 'armenia', maxKm: 3 }])
    expect(tiersForCity(tiers, 'pereira')).toEqual([{ cityId: null, maxKm: 2 }])
  })
})
