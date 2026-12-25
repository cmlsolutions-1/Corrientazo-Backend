import {
  eventChecksum,
  integritySignature,
  isValidEventChecksum,
  sanitizedTransaction,
  toCents,
  type WompiEvent,
} from './wompi-signatures.js'

/** Ejemplo de la sección "Eventos" de docs.wompi.co (secreto de ejemplo público). */
const DOC_EVENT: WompiEvent = {
  event: 'transaction.updated',
  data: {
    transaction: { id: '1234-1610641025-49201', status: 'APPROVED', amount_in_cents: 4490000 },
  },
  environment: 'prod',
  signature: {
    properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
    checksum: '0'.repeat(64),
  },
  timestamp: 1530291411,
}
const DOC_EVENTS_SECRET = 'prod_events_OcHnIzeBl5socpwByQ4hA52Em3USQ93Z'
/**
 * SHA-256 de la cadena de ejemplo de la documentación
 * ("1234-1610641025-49201APPROVED44900001530291411prod_events_…"). Ojo: el hash impreso en la
 * documentación (3476DDA5…) NO corresponde a esa cadena; se verificó con `node:crypto`.
 */
const DOC_EVENT_SHA256 = '5a18ec5e8fdb7df463e9f94774cba8f583ba21bd04a09ceff2ea68a4bc0aefbe'

describe('firmas de Wompi', () => {
  it('firma de integridad: vector de la documentación del widget', () => {
    expect(
      integritySignature(
        'sk8-438k4-xmxm392-sn2m',
        2490000n,
        'COP',
        'prod_integrity_Z5mMke9x0k8gpErbDqwrJXMqsI6SFli6',
      ),
    ).toBe('37c8407747e595535433ef8f6a811d853cd943046624a0ec04662b17bbf33bf5')
  })

  it('COP enteros a centavos', () => {
    expect(toCents(33600n)).toBe(3360000n)
    expect(toCents(1n)).toBe(100n)
  })

  it('checksum del evento: propiedades de data + timestamp + secreto', () => {
    expect(eventChecksum(DOC_EVENT, DOC_EVENTS_SECRET)).toBe(DOC_EVENT_SHA256)
  })

  it('acepta el checksum en mayúsculas o minúsculas, en el cuerpo y en la cabecera', () => {
    const event = {
      ...DOC_EVENT,
      signature: { ...DOC_EVENT.signature, checksum: DOC_EVENT_SHA256.toUpperCase() },
    }
    expect(isValidEventChecksum(event, undefined, DOC_EVENTS_SECRET)).toBe(true)
    expect(isValidEventChecksum(event, DOC_EVENT_SHA256, DOC_EVENTS_SECRET)).toBe(true)
  })

  it('rechaza otro secreto, un dato alterado o una cabecera distinta del cuerpo', () => {
    const event = {
      ...DOC_EVENT,
      signature: { ...DOC_EVENT.signature, checksum: DOC_EVENT_SHA256 },
    }
    expect(isValidEventChecksum(event, undefined, 'otro-secreto')).toBe(false)
    expect(isValidEventChecksum(event, '0'.repeat(64), DOC_EVENTS_SECRET)).toBe(false)
    const tampered = {
      ...event,
      data: { transaction: { ...(event.data.transaction as object), amount_in_cents: 100 } },
    }
    expect(isValidEventChecksum(tampered, undefined, DOC_EVENTS_SECRET)).toBe(false)
    expect(
      isValidEventChecksum({ ...event, timestamp: 1530291412 }, undefined, DOC_EVENTS_SECRET),
    ).toBe(false)
  })

  it('una propiedad inexistente se concatena vacía (y la firma no coincide)', () => {
    const event = {
      ...DOC_EVENT,
      signature: { ...DOC_EVENT.signature, properties: ['transaction.nope'] },
    }
    expect(eventChecksum(event, 's')).not.toBe(eventChecksum(DOC_EVENT, 's'))
  })

  it('gateway_payload no guarda datos del pagador ni del medio de pago', () => {
    const payload = sanitizedTransaction({
      id: 't-1',
      status: 'APPROVED',
      amount_in_cents: 100,
      reference: 'r',
      currency: 'COP',
      ...({
        customer_email: 'pagador@example.com',
        payment_method: { type: 'CARD', extra: { last_four: '4242' } },
      } as object),
    })
    expect(JSON.stringify(payload)).not.toMatch(/pagador|4242|payment_method/)
    expect(payload).toMatchObject({ id: 't-1', status: 'APPROVED', amountInCents: 100 })
  })
})
