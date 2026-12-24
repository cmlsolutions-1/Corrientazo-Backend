import {
  type CurrentPlatformPromotion,
  percentHundredths,
  percentOf,
  platformDiscountFor,
  settle,
  settlementFor,
} from './settlement.js'

const promo = (
  id: string,
  kind: 'FOOD' | 'DELIVERY',
  percent: string,
  name = `Promo ${id}`,
): CurrentPlatformPromotion => ({ id, kind, percent, name })

describe('percentOf (round como PostgreSQL)', () => {
  it.each([
    [30000n, '15.00', 4500n],
    [4000n, '10.00', 400n],
    [12345n, '15.00', 1852n], // 1851.75
    [4005n, '10.00', 401n], // 400.5: mitad hacia arriba
    [4004n, '12.50', 501n], // 500.5
    [1n, '49.99', 0n],
    [1n, '50.00', 1n],
    [0n, '15.00', 0n],
    [99999n, '100', 99999n],
  ])('%s × %s%% = %s', (base, percent, expected) => {
    expect(percentOf(base, percent)).toBe(expected)
  })

  it('acepta los formatos de numeric(5,2) y rechaza los inválidos', () => {
    expect(percentHundredths('15')).toBe(1500n)
    expect(percentHundredths('15.5')).toBe(1550n)
    expect(percentHundredths('0.01')).toBe(1n)
    expect(() => percentHundredths('100.01')).toThrow()
    expect(() => percentHundredths('-1')).toThrow()
    expect(() => percentHundredths('1e2')).toThrow()
  })
})

describe('settlementFor (comisiones y netos)', () => {
  it('replica settlementFor del frontend', () => {
    expect(settlementFor(30000n, 4000n, '15.00', '10.00')).toEqual({
      foodCommission: 4500n,
      deliveryCommission: 400n,
      restaurantNet: 25500n,
      courierNet: 3600n,
    })
  })

  it('con comisión 0 el proveedor recibe todo', () => {
    expect(settlementFor(30000n, 4000n, '0', '0')).toMatchObject({
      restaurantNet: 30000n,
      courierNet: 4000n,
    })
  })
})

describe('platformDiscountFor (RN-28, ADR-24)', () => {
  const commissions = { foodCommission: 4500n, deliveryCommission: 400n } // 15 % y 10 %

  it('sin promociones no hay descuento', () => {
    expect(platformDiscountFor([], 30000n, 4000n, commissions)).toEqual({
      food: { promotion: null, amount: 0n },
      delivery: { promotion: null, amount: 0n },
      total: 0n,
      names: [],
    })
  })

  it('elige la mayor promoción que cabe en la comisión, una por tipo', () => {
    const promotions = [
      promo('f5', 'FOOD', '5'),
      promo('f15', 'FOOD', '15'), // 4500: cabe exacto
      promo('f20', 'FOOD', '20'), // 6000: no cabe
      promo('d10', 'DELIVERY', '10'), // 400: cabe exacto
      promo('d50', 'DELIVERY', '50'), // 2000: no cabe
    ]
    const result = platformDiscountFor(promotions, 30000n, 4000n, commissions)
    expect(result.food).toEqual({ promotion: promotions[1], amount: 4500n })
    expect(result.delivery).toEqual({ promotion: promotions[3], amount: 400n })
    expect(result.total).toBe(4900n)
    expect(result.names).toEqual(['Promo f15', 'Promo d10'])
  })

  it('si ninguna cabe, no aplica ninguna', () => {
    const result = platformDiscountFor([promo('f', 'FOOD', '16')], 30000n, 4000n, commissions)
    expect(result.food).toEqual({ promotion: null, amount: 0n })
  })

  it('a igual porcentaje gana la primera (orden estable, como el sort del frontend)', () => {
    const promotions = [promo('a', 'FOOD', '10'), promo('b', 'FOOD', '10.00')]
    expect(platformDiscountFor(promotions, 30000n, 0n, commissions).food.promotion?.id).toBe('a')
  })

  it('un descuento que redondea a 0 no aplica (el CHECK exige promoción ⇔ descuento > 0)', () => {
    const result = platformDiscountFor([promo('d', 'DELIVERY', '1')], 0n, 0n, {
      foodCommission: 0n,
      deliveryCommission: 0n,
    })
    expect(result.delivery).toEqual({ promotion: null, amount: 0n })
    expect(result.names).toEqual([])
  })

  it('borde de redondeo: el descuento redondeado se compara con la comisión redondeada', () => {
    // 4005 × 10 % = 400.5 → 401 de comisión; una promoción del 10 % da 401 y cabe.
    const fee = 4005n
    const { deliveryCommission } = settlementFor(0n, fee, '0', '10')
    const result = platformDiscountFor([promo('d', 'DELIVERY', '10')], 0n, fee, {
      foodCommission: 0n,
      deliveryCommission,
    })
    expect(result.delivery.amount).toBe(401n)
  })
})

describe('settle', () => {
  it('los netos no cambian con el descuento y el total lo resta (columnas generadas)', () => {
    const without = settle({
      foodSubtotal: 30000n,
      deliveryFee: 4000n,
      foodCommissionPct: '15.00',
      deliveryCommissionPct: '10.00',
      promotions: [],
    })
    const withPromos = settle({
      foodSubtotal: 30000n,
      deliveryFee: 4000n,
      foodCommissionPct: '15.00',
      deliveryCommissionPct: '10.00',
      promotions: [promo('f', 'FOOD', '10'), promo('d', 'DELIVERY', '10')],
    })
    expect(without.total).toBe(34000n)
    expect(withPromos.total).toBe(34000n - 3000n - 400n)
    expect(withPromos.restaurantNet).toBe(without.restaurantNet)
    expect(withPromos.courierNet).toBe(without.courierNet)
    expect(withPromos.foodCommission).toBe(4500n) // la comisión se calcula antes (D-7)
  })
})
