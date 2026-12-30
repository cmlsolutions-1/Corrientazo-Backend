import type { TransactionStatus } from './entities/payment-transaction.entity.js'
import {
  chargeTransition,
  conceptAmount,
  effectiveCharge,
  EXPIRED_DETAIL,
  isExpired,
  isOrderPaid,
  paymentDeadline,
  providerPaymentStatus,
  retryBlock,
} from './payment-state.js'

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

const charge = (
  id: string,
  status: TransactionStatus,
  minute: number,
  statusDetail: string | null = null,
) => ({ id, status, statusDetail, createdAt: new Date(Date.UTC(2026, 11, 30, 12, minute)) })

describe('effectiveCharge', () => {
  it('el aprobado gana sobre intentos posteriores; si no hay, el más reciente', () => {
    const first = charge('a', 'DECLINED', 0)
    const second = charge('b', 'PENDING', 10)
    expect(effectiveCharge([second, first])).toBe(second)
    const approvedFirst = charge('a', 'APPROVED', 0)
    expect(effectiveCharge([second, approvedFirst])).toBe(approvedFirst)
    expect(effectiveCharge([])).toBeNull()
  })
})

describe('retryBlock (D-16)', () => {
  const created = new Date(Date.UTC(2026, 11, 30, 12, 0))
  const deadline = paymentDeadline(created, 60 * 60_000)
  const now = new Date(Date.UTC(2026, 11, 30, 12, 30))
  const base = { deadline, now, anyOrderClosed: false }

  it('se puede reintentar un rechazo, un error o una anulación de la pasarela dentro del plazo', () => {
    for (const status of ['DECLINED', 'ERROR', 'VOIDED'] as const) {
      expect(retryBlock({ ...base, charges: [charge('a', status, 0)] })).toBeNull()
    }
  })

  it('ya pagado, todavía pendiente, vencido o con pedidos cerrados: no', () => {
    expect(
      retryBlock({ ...base, charges: [charge('a', 'APPROVED', 0), charge('b', 'DECLINED', 5)] }),
    ).toBe('ALREADY_PAID')
    expect(retryBlock({ ...base, charges: [charge('a', 'PENDING', 0)] })).toBe('STILL_PENDING')
    expect(retryBlock({ ...base, now: deadline, charges: [charge('a', 'DECLINED', 0)] })).toBe(
      'EXPIRED',
    )
    expect(retryBlock({ ...base, charges: [charge('a', 'VOIDED', 0, EXPIRED_DETAIL)] })).toBe(
      'EXPIRED',
    )
    expect(
      retryBlock({ ...base, anyOrderClosed: true, charges: [charge('a', 'DECLINED', 0)] }),
    ).toBe('ORDERS_CLOSED')
  })

  it('el plazo es desde la compra, no desde el último intento', () => {
    expect(paymentDeadline(created, 60 * 60_000).toISOString()).toBe('2026-12-30T13:00:00.000Z')
  })
})

describe('estado del cobro para el restaurante (D-15)', () => {
  const p = (...statuses: Array<'PENDING' | 'APPROVED' | 'REJECTED' | 'REFUNDED'>) =>
    statuses.map((status) => ({ status }))

  it('pagado solo con comida y domicilio aprobados', () => {
    expect(isOrderPaid(p('APPROVED', 'APPROVED'))).toBe(true)
    expect(isOrderPaid(p('APPROVED', 'PENDING'))).toBe(false)
    expect(isOrderPaid([])).toBe(false)
  })

  it('esperando pago, pagado, sin pago o reembolsado', () => {
    expect(providerPaymentStatus(p('PENDING', 'PENDING'))).toBe('AWAITING_PAYMENT')
    expect(providerPaymentStatus([])).toBe('AWAITING_PAYMENT')
    expect(providerPaymentStatus(p('APPROVED', 'APPROVED'))).toBe('PAID')
    expect(providerPaymentStatus(p('REJECTED', 'REJECTED'))).toBe('NOT_PAID')
    expect(providerPaymentStatus(p('REFUNDED', 'REFUNDED'))).toBe('REFUNDED')
  })
})
