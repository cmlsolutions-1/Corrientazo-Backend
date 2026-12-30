import { NotificationMessages as M, statusChangeRecipients } from './notification-messages.js'

describe('NotificationMessages', () => {
  it('usa los textos del frontend', () => {
    expect(M.orderCreated('COR-1', 'Juan David')).toBe(
      'Nuevo pedido COR-1; domiciliario asignado: Juan David.',
    )
    expect(M.orderCreated('COR-1', null)).toBe('Nuevo pedido COR-1.')
    expect(M.statusChanged('COR-1', 'PREPARING')).toBe('COR-1: En preparación')
    expect(M.statusChanged('COR-1', 'ON_THE_WAY')).toBe('COR-1 fue recogido y va en camino.')
    expect(M.statusChanged('COR-1', 'DELIVERED')).toBe('COR-1 fue entregado. Ya puedes reseñarlo.')
    expect(M.courierAssigned('COR-1', 'AUTO')).toBe('Te asignamos automáticamente el pedido COR-1.')
    expect(M.courierAssigned('COR-1', 'ADMIN')).toBe('Te asignaron el pedido COR-1')
    expect(M.courierAssigned('COR-1', 'ADMIN', 'La Sazón')).toBe(
      'Te asignaron el pedido COR-1. Ya está listo: recógelo en La Sazón.',
    )
    expect(M.chatMessage('COR-1', 'COURIER', 'Ya llegué')).toBe(
      'COR-1: tu domiciliario escribió «Ya llegué».',
    )
    expect(M.chatMessage('COR-1', 'CUSTOMER', null)).toBe(
      'COR-1: tienes un mensaje nuevo del cliente.',
    )
    expect(M.readyForPickup('COR-1', 'La Sazón')).toBe(
      'COR-1 está listo. Ya puedes recogerlo en La Sazón.',
    )
    expect(M.deliveryFailed('COR-1', 'El cliente rechazó recibir el pedido')).toBe(
      'COR-1: entrega no completada (El cliente rechazó recibir el pedido). Caso pendiente de revisión.',
    )
  })

  it('suspensión: lista hasta 15 pedidos y cuenta el resto (D-20)', () => {
    const numbers = Array.from({ length: 17 }, (_, i) => `COR-${i + 1}`)
    const text = M.suspendedWithOrders('el restaurante X', numbers)
    expect(text).toContain('COR-15 y 2 más.')
    expect(text).not.toContain('COR-16')
    expect(text.length).toBeLessThan(500)
  })

  it('los avisos de pagos y liquidaciones no llevan montos ni referencias', () => {
    for (const text of [
      M.paymentApproved('COR-1'),
      M.paymentNotApproved('COR-1'),
      M.payoutPaid('COR-1'),
    ]) {
      expect(text).not.toMatch(/\$|\d{4,}/)
    }
  })
})

describe('statusChangeRecipients', () => {
  it('el cliente recibe los cambios que no hizo él', () => {
    expect(statusChangeRecipients('CONFIRMED', 'RESTAURANT')).toEqual(['CUSTOMER'])
    expect(statusChangeRecipients('READY', 'RESTAURANT')).toEqual(['CUSTOMER', 'COURIER'])
    expect(statusChangeRecipients('ON_THE_WAY', 'COURIER')).toEqual(['CUSTOMER'])
    expect(statusChangeRecipients('REJECTED', 'RESTAURANT')).toEqual(['CUSTOMER'])
  })

  it('si el cliente cancela, se avisa al restaurante y no a él mismo', () => {
    expect(statusChangeRecipients('CANCELLED', 'CUSTOMER')).toEqual(['RESTAURANT'])
  })

  it('si el admin cancela, se avisa a los dos', () => {
    expect(statusChangeRecipients('CANCELLED', 'SUPERADMIN')).toEqual(['CUSTOMER', 'RESTAURANT'])
  })

  it('la cancelación del sistema (pago vencido) solo al cliente (D-12)', () => {
    expect(statusChangeRecipients('CANCELLED', 'SYSTEM')).toEqual(['CUSTOMER'])
  })

  it('NOT_RECEIVED lo avisa delivery.failed (sin duplicar)', () => {
    expect(statusChangeRecipients('NOT_RECEIVED', 'COURIER')).toEqual([])
  })
})
