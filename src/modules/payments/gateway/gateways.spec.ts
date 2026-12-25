import { FAKE_WOMPI_CREDENTIALS, FakePaymentGateway, signFakeEvent } from './fake.gateway.js'
import { GatewayEventError } from './payment-gateway.js'
import { integritySignature } from './wompi-signatures.js'
import { WompiPaymentGateway } from './wompi.gateway.js'

const HOUR = 3_600_000
const NOW = new Date('2026-12-24T17:00:00Z')
const charge = { id: '6f0c3c1e-4c1b-4a55-9a59-1e0d8c4f2a10', amount: 33600n, currency: 'COP' }

const rejection = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return error instanceof GatewayEventError ? error.reason : 'OTHER'
  }
  return 'NONE'
}

describe('FakePaymentGateway', () => {
  const gateway = new FakePaymentGateway(25 * HOUR)

  it('prepara el cobro con la firma de integridad de Wompi y el monto en centavos', () => {
    const session = gateway.prepareCharge({
      reference: charge.id,
      amountInCents: 3360000n,
      currency: 'COP',
    })
    expect(session).toMatchObject({
      publicKey: FAKE_WOMPI_CREDENTIALS.publicKey,
      reference: charge.id,
      amountInCents: '3360000',
      currency: 'COP',
      webCheckoutUrl: 'https://checkout.wompi.co/p/',
    })
    expect(session.integritySignature).toBe(
      integritySignature(charge.id, 3360000n, 'COP', FAKE_WOMPI_CREDENTIALS.integritySecret),
    )
  })

  it('sus eventos simulados pasan la verificación y se interpretan', () => {
    const event = gateway.simulateEvent(charge, 'APPROVED', NOW)
    const parsed = gateway.parseEvent(event.body, event.checksum, NOW)
    expect(parsed).toMatchObject({
      kind: 'transaction',
      transaction: { reference: charge.id, status: 'APPROVED', amountInCents: 3360000n },
    })
  })

  it('rechaza firma inválida, evento viejo, del futuro o mal formado', () => {
    const event = gateway.simulateEvent(charge, 'APPROVED', NOW)
    expect(rejection(() => gateway.parseEvent(event.body, 'f'.repeat(64), NOW))).toBe(
      'INVALID_SIGNATURE',
    )
    const forged = signFakeEvent(
      { id: 'x', status: 'APPROVED', amount_in_cents: 1, reference: charge.id, currency: 'COP' },
      NOW,
      'otro-secreto',
    )
    expect(rejection(() => gateway.parseEvent(forged.body, forged.checksum, NOW))).toBe(
      'INVALID_SIGNATURE',
    )
    const old = gateway.simulateEvent(charge, 'APPROVED', new Date(NOW.getTime() - 26 * HOUR))
    expect(rejection(() => gateway.parseEvent(old.body, old.checksum, NOW))).toBe('STALE')
    const future = gateway.simulateEvent(charge, 'APPROVED', new Date(NOW.getTime() + HOUR))
    expect(rejection(() => gateway.parseEvent(future.body, future.checksum, NOW))).toBe('STALE')
    expect(rejection(() => gateway.parseEvent({ event: 'x' }, undefined, NOW))).toBe('MALFORMED')
    expect(rejection(() => gateway.parseEvent('texto', undefined, NOW))).toBe('MALFORMED')
  })

  it('un evento firmado de otro tipo no es una transacción', () => {
    const event = signFakeEvent(
      { id: 'x', status: 'APPROVED', amount_in_cents: 1, reference: 'r', currency: 'COP' },
      NOW,
    )
    event.body.event = 'nequi_token.updated'
    expect(gateway.parseEvent(event.body, undefined, NOW)).toEqual({
      kind: 'other',
      event: 'nequi_token.updated',
    })
  })

  it('un estado que no conoce queda como UNKNOWN', () => {
    const event = gateway.simulateEvent(charge, 'APPROVED', NOW, { status: 'REVERSED' })
    const parsed = gateway.parseEvent(event.body, event.checksum, NOW)
    expect(parsed.kind === 'transaction' && parsed.transaction.status).toBe('UNKNOWN')
  })

  it('recuerda las transacciones simuladas', async () => {
    const event = gateway.simulateEvent(charge, 'DECLINED', NOW)
    const id = (event.body.data.transaction as { id: string }).id
    await expect(gateway.findTransaction(id)).resolves.toMatchObject({ status: 'DECLINED' })
    await expect(gateway.findTransaction('nope')).resolves.toBeNull()
  })
})

describe('WompiPaymentGateway.findTransaction', () => {
  const gateway = new WompiPaymentGateway(
    {
      publicKey: 'pub_test_x',
      privateKey: 'prv_test_x',
      integritySecret: 'test_integrity_x',
      eventsSecret: 'test_events_x',
      apiUrl: 'https://sandbox.wompi.co/v1/',
    },
    25 * HOUR,
  )
  afterEach(() => vi.restoreAllMocks())

  it('consulta con la llave privada y no guarda datos del pagador', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: '1234-1610641025-49201',
            status: 'APPROVED',
            amount_in_cents: 3360000,
            reference: charge.id,
            currency: 'COP',
            customer_email: 'pagador@example.com',
          },
        }),
        { status: 200 },
      ),
    )
    const transaction = await gateway.findTransaction('1234-1610641025-49201')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://sandbox.wompi.co/v1/transactions/1234-1610641025-49201',
      expect.objectContaining({ headers: { Authorization: 'Bearer prv_test_x' } }),
    )
    expect(transaction).toMatchObject({ status: 'APPROVED', amountInCents: 3360000n })
    expect(JSON.stringify(transaction?.payload)).not.toContain('pagador')
  })

  it('404 es null; otro error se propaga', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 404 }))
    await expect(gateway.findTransaction('x')).resolves.toBeNull()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }))
    await expect(gateway.findTransaction('x')).rejects.toThrow(/500/)
  })
})
