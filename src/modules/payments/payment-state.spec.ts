import type { TransactionStatus } from './entities/payment-transaction.entity.js'
import { chargeTransition, conceptAmount, EXPIRED_DETAIL, isExpired } from './payment-state.js'

describe('chargeTransition', () => {
  const cases: Array<[TransactionStatus, TransactionStatus, string]> = [
    ['PENDING', 'APPROVED', 'APPLY'],
    ['PENDING', 'DECLINED', 'APPLY'],
    ['PENDING', 'ERROR', 'APPLY'],
    ['PENDING', 'VOIDED', 'APPLY'],
    ['APPROVED', 'APPROVED', 'DUPLICATE'],
    ['DECLINED', 'DECLINED', 'DUPLICATE'],
    ['APPROVED', 'DECLINED', 'IGNORE'],
    ['APPROVED', 'VOIDED', 'IGNORE'],
    ['APPROVED', 'PENDING', 'IGNORE'],
    // El dinero llegó: gana sobre un rechazo, un error o una expiración previa (D-13).
    ['DECLINED', 'APPROVED', 'APPLY'],
    ['ERROR', 'APPROVED', 'APPLY'],
    ['VOIDED', 'APPROVED', 'APPLY'],
    ['DECLINED', 'ERROR', 'IGNORE'],
    ['VOIDED', 'PENDING', 'IGNORE'],
  ]
  it.each(cases)('%s → %s: %s', (from, to, expected) => {
    expect(chargeTransition(from, to)).toBe(expected)
  })
})

describe('conceptAmount', () => {
  const order = {
    foodSubtotal: 30000n,
    foodDiscountAmount: 1000n,
    deliveryFee: 4000n,
    deliveryDiscountAmount: 400n,
  }

  it('cada concepto neto de su descuento; la suma es el total del pedido', () => {
    expect(conceptAmount(order, 'FOOD')).toBe(29000n)
    expect(conceptAmount(order, 'DELIVERY')).toBe(3600n)
    expect(conceptAmount(order, 'FOOD') + conceptAmount(order, 'DELIVERY')).toBe(
      30000n + 4000n - 1000n - 400n,
    )
  })
})

describe('isExpired', () => {
  it('solo un VOIDED marcado por la tarea de expiración', () => {
    expect(isExpired({ status: 'VOIDED', statusDetail: EXPIRED_DETAIL })).toBe(true)
    expect(isExpired({ status: 'VOIDED', statusDetail: 'Anulada por la pasarela' })).toBe(false)
    expect(isExpired({ status: 'PENDING', statusDetail: EXPIRED_DETAIL })).toBe(false)
  })
})
