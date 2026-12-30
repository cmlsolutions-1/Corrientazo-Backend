import { chatWindow, QUICK_REPLY_CODES, quickReplyText } from './chat-rules.js'

describe('chat-rules', () => {
  it('ventana: cerrado antes de la recogida, abierto en camino y en solo lectura después', () => {
    const at = new Date()
    expect(chatWindow('READY', null)).toBe('NOT_OPEN')
    expect(chatWindow('CANCELLED', null)).toBe('NOT_OPEN')
    expect(chatWindow('ON_THE_WAY', at)).toBe('OPEN')
    expect(chatWindow('DELIVERED', at)).toBe('CLOSED')
    expect(chatWindow('NOT_RECEIVED', at)).toBe('CLOSED')
  })

  it('cada rol solo usa sus mensajes rápidos', () => {
    expect(quickReplyText('COURIER', 'ARRIVED')).toBe('Ya llegué')
    expect(quickReplyText('CUSTOMER', 'COMING_DOWN')).toBe('Ya bajo')
    expect(quickReplyText('CUSTOMER', 'ARRIVED')).toBeNull()
    expect(quickReplyText('COURIER', 'toString')).toBeNull()
    expect(QUICK_REPLY_CODES).toHaveLength(8)
  })
})
