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
    expect(M.deliveryFailed('COR-1', 'El cliente rechazó recibir el pedido')).toBe(
      'COR-1: entrega no completada (El cliente rechazó recibir el pedido). Caso pendiente de revisión.',
    )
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
    expect(statusChangeRecipients('ON_THE_WAY', 'COURIER')).toEqual(['CUSTOMER'])
    expect(statusChangeRecipients('REJECTED', 'RESTAURANT')).toEqual(['CUSTOMER'])
  })

  it('si el cliente cancela, se avisa al restaurante y no a él mismo', () => {
    expect(statusChangeRecipients('CANCELLED', 'CUSTOMER')).toEqual(['RESTAURANT'])
  })

  it('si el admin cancela, se avisa a los dos', () => {
    expect(statusChangeRecipients('CANCELLED', 'SUPERADMIN')).toEqual(['CUSTOMER', 'RESTAURANT'])
  })

  it('NOT_RECEIVED lo avisa delivery.failed (sin duplicar)', () => {
    expect(statusChangeRecipients('NOT_RECEIVED', 'COURIER')).toEqual([])
  })
})
