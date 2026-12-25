import { isMaskedDestination, type PayoutFacts, payoutReadiness } from './payout-rules.js'

const at = new Date('2026-12-20T17:00:00Z')

/** Un pedido listo para autorizar: cada caso rompe una sola condición. */
const ready = (): PayoutFacts => ({
  status: 'DELIVERED',
  pickedUpAt: at,
  deliveredAt: at,
  financesPostedAt: at,
  reviewedAt: at,
  collectionApproved: true,
  hasRefund: false,
  payout: null,
  account: { beneficiaryLabel: 'Doña María · DEMO', destinationMasked: 'Cuenta demo ••••1234' },
  net: 10_200n,
})

describe('payoutReadiness (RN-29, payoutReadiness del frontend)', () => {
  it('sin bloqueos, se puede autorizar', () => {
    expect(payoutReadiness(ready())).toBeNull()
  })

  it.each<[string, Partial<PayoutFacts>, string]>([
    ['no entregado', { status: 'ON_THE_WAY' }, 'DELIVERY_NOT_VERIFIED'],
    ['NO_RECIBIDO (D-4)', { status: 'NOT_RECEIVED' }, 'DELIVERY_NOT_VERIFIED'],
    ['sin QR de recogida', { pickedUpAt: null }, 'DELIVERY_NOT_VERIFIED'],
    ['sin QR de entrega', { deliveredAt: null }, 'DELIVERY_NOT_VERIFIED'],
    ['sin finanzas consolidadas', { financesPostedAt: null }, 'DELIVERY_NOT_VERIFIED'],
    ['sin corroborar la entrega', { reviewedAt: null }, 'DELIVERY_NOT_REVIEWED'],
    ['sin recaudo aprobado', { collectionApproved: false }, 'COLLECTION_NOT_CONFIRMED'],
    ['con un reembolso', { hasRefund: true }, 'REFUND_INVOLVED'],
    ['ya pagado', { payout: { paidAt: at } }, 'PAYOUT_ALREADY_PAID'],
    ['ya autorizado', { payout: { paidAt: null } }, 'PAYOUT_ALREADY_AUTHORIZED'],
    ['sin cuenta', { account: null }, 'PAYOUT_ACCOUNT_MISSING'],
    [
      'cuenta sin beneficiario',
      { account: { beneficiaryLabel: ' ', destinationMasked: '••••1' } },
      'PAYOUT_ACCOUNT_MISSING',
    ],
    ['neto cero', { net: 0n }, 'NET_NOT_POSITIVE'],
    ['neto negativo', { net: -1n }, 'NET_NOT_POSITIVE'],
  ])('%s → %s', (_, change, code) => {
    expect(payoutReadiness({ ...ready(), ...change })?.code).toBe(code)
  })

  it('respeta el orden del frontend: la verificación va antes que la corroboración', () => {
    expect(payoutReadiness({ ...ready(), deliveredAt: null, reviewedAt: null })).toEqual({
      code: 'DELIVERY_NOT_VERIFIED',
      message: 'Falta verificar la recogida y la entrega con los QR del pedido.',
    })
    expect(payoutReadiness({ ...ready(), reviewedAt: null, account: null })?.message).toBe(
      'Superadministración debe corroborar la entrega.',
    )
  })
})

describe('isMaskedDestination', () => {
  it.each([
    'Bancolombia ••••1234',
    'Cuenta demo ••••5678',
    'Nequi ****9876',
    'Banco ••••',
    'Daviplata *12',
  ])('acepta %s', (value) => {
    expect(isMaskedDestination(value)).toBe(true)
  })

  it.each([
    ['sin máscara', 'Bancolombia 12345678901'],
    ['sin máscara ni dígitos', 'Bancolombia ahorros'],
    ['número completo con un asterisco', '12345678901*'],
    ['más de cuatro dígitos visibles', 'Banco ••••12345'],
    ['dígitos repartidos', 'Banco 12 34 5 ••••'],
  ])('rechaza %s', (_, value) => {
    expect(isMaskedDestination(value)).toBe(false)
  })
})
