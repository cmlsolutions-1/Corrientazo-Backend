import { matchesQr, newQrToken, parseQr, qrPayload } from './order-qr.js'

const ORDER = '8a1f0c2e-5b7d-4c3a-9e21-0f6b8d4c2a17'
const OTHER = '1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b'

describe('QR del pedido', () => {
  it('genera tokens de 40 caracteres hex distintos', () => {
    const a = newQrToken()
    expect(a).toMatch(/^[0-9a-f]{40}$/)
    expect(newQrToken()).not.toBe(a)
  })

  it('arma y vuelve a leer el contenido corrientazo:v1:<etapa>:<pedido>:<token>', () => {
    const token = newQrToken()
    const payload = qrPayload('pickup', ORDER, token)
    expect(payload).toBe(`corrientazo:v1:pickup:${ORDER}:${token}`)
    expect(parseQr(`  ${payload}\n`)).toEqual({ stage: 'pickup', orderId: ORDER, token })
  })

  it.each(['', 'hola', `corrientazo:v2:pickup:${ORDER}:${'a'.repeat(40)}`])(
    'rechaza lo que no tiene el formato: %j',
    (scanned) => expect(parseQr(scanned)).toBeNull(),
  )

  it('acepta el QR correcto', () => {
    const token = newQrToken()
    expect(matchesQr(qrPayload('delivery', ORDER, token), 'delivery', ORDER, token)).toBe(true)
  })

  it('rechaza el QR de otra etapa, de otro pedido o con otro token', () => {
    const token = newQrToken()
    expect(matchesQr(qrPayload('pickup', ORDER, token), 'delivery', ORDER, token)).toBe(false)
    expect(matchesQr(qrPayload('pickup', OTHER, token), 'pickup', ORDER, token)).toBe(false)
    expect(matchesQr(qrPayload('pickup', ORDER, newQrToken()), 'pickup', ORDER, token)).toBe(false)
  })

  it('sin token esperado (aún no generado) nunca coincide', () => {
    expect(matchesQr(qrPayload('pickup', ORDER, newQrToken()), 'pickup', ORDER, null)).toBe(false)
  })
})
