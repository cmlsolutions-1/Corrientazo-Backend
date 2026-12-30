import type { EventEmitter2 } from '@nestjs/event-emitter'
import type { DataSource } from 'typeorm'
import type { CustomerOrder, OrderStatus } from '../entities/customer-order.entity.js'
import { ORDER_EVENTS } from '../events/order-events.js'
import type { OrderLifecycleHooks } from '../order-lifecycle.hooks.js'
import { OrderTransitionsService } from './order-transitions.service.js'

function setup(status: OrderStatus | null, affected = 1) {
  const order = status
    ? ({
        id: 'o1',
        orderNumber: 'COR-1050',
        customerId: 'c1',
        restaurantId: 'r1',
        status,
        version: 3,
      } as CustomerOrder)
    : null
  const execute = vi.fn().mockResolvedValue({ affected })
  const where = vi.fn().mockReturnValue({ execute })
  const set = vi.fn().mockReturnValue({ where })
  const builder = { update: vi.fn().mockReturnValue({ set }) }
  const manager = {
    findOne: vi.fn().mockResolvedValue(order),
    insert: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([{ product_id: 'p1', quantity: '2' }]),
    createQueryBuilder: vi.fn().mockReturnValue(builder),
  }
  const dataSource = {
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const hooks = {
    beforeStatusChange: vi.fn().mockResolvedValue(undefined),
    statusChanged: vi.fn().mockResolvedValue([{ name: 'delivery.x', payload: { orderId: 'o1' } }]),
  }
  const events = { emit: vi.fn() }
  const service = new OrderTransitionsService(
    dataSource,
    hooks as unknown as OrderLifecycleHooks,
    events as unknown as EventEmitter2,
  )
  return { service, manager, hooks, events, set, where }
}

const restaurant = { id: 'u-r', role: 'RESTAURANT' as const }
const customer = { id: 'c1', role: 'CUSTOMER' as const }

describe('OrderTransitionsService', () => {
  it('confirma con bloqueo optimista, registra el evento y emite después', async () => {
    const { service, manager, hooks, events, where } = setup('PENDING')
    await service.transition('o1', 'CONFIRMED', restaurant, { restaurantId: 'r1' })

    expect(manager.findOne).toHaveBeenCalledWith(expect.anything(), {
      where: { id: 'o1', restaurantId: 'r1' },
    })
    expect(where).toHaveBeenCalledWith('id = :id AND status = :from AND version = :version', {
      id: 'o1',
      from: 'PENDING',
      version: 3,
    })
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), {
      orderId: 'o1',
      eventType: 'STATUS_CHANGED',
      fromStatus: 'PENDING',
      toStatus: 'CONFIRMED',
      actorUserId: 'u-r',
      description: 'Estado: Confirmado',
    })
    expect(hooks.statusChanged).toHaveBeenCalledWith(manager, {
      orderId: 'o1',
      from: 'PENDING',
      to: 'CONFIRMED',
      actorUserId: 'u-r',
    })
    expect(events.emit).toHaveBeenCalledWith(
      ORDER_EVENTS.statusChanged,
      expect.objectContaining({ orderId: 'o1', from: 'PENDING', to: 'CONFIRMED' }),
    )
    // Los eventos del gancho (logística) también salen después del commit.
    expect(events.emit).toHaveBeenCalledWith('delivery.x', { orderId: 'o1' })
  })

  it.each([
    ['REJECTED', restaurant, { restaurantId: 'r1' }],
    ['CANCELLED', customer, { customerId: 'c1' }],
  ] as const)(
    '%s devuelve el inventario, marca stock_released_at y libera la entrega (D-6)',
    async (to, actor, scope) => {
      const { service, manager, hooks, set } = setup('PENDING')
      await service.transition('o1', to, actor, scope)
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({ status: to, stockReleasedAt: expect.any(Function) }),
      )
      expect(manager.query).toHaveBeenCalledTimes(1) // lee las cantidades por producto
      expect(manager.createQueryBuilder).toHaveBeenCalledTimes(2) // estado + un producto
      expect(hooks.statusChanged).toHaveBeenCalledWith(manager, {
        orderId: 'o1',
        from: 'PENDING',
        to,
        actorUserId: actor.id,
      })
    },
  )

  it('si un gancho veta la transición (D-15: sin pago), no se cambia nada ni se emite', async () => {
    const { service, manager, hooks, events, set } = setup('PENDING')
    hooks.beforeStatusChange.mockRejectedValueOnce(
      Object.assign(new Error('sin pago'), { code: 'ORDER_PAYMENT_PENDING' }),
    )
    await expect(
      service.transition('o1', 'CONFIRMED', restaurant, { restaurantId: 'r1' }),
    ).rejects.toMatchObject({ code: 'ORDER_PAYMENT_PENDING' })
    expect(set).not.toHaveBeenCalled()
    expect(manager.insert).not.toHaveBeenCalled()
    expect(hooks.statusChanged).not.toHaveBeenCalled()
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('la cancelación por pago vencido es del sistema: actor NULL y motivo en la historia (D-12)', async () => {
    const { service, manager, hooks, set } = setup('PENDING')
    const order = { id: 'o1', status: 'PENDING', version: 3, orderNumber: 'COR-1' }
    const applied = await service.cancelForExpiredPayment(manager as never, order as never)
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'CANCELLED', stockReleasedAt: expect.any(Function) }),
    )
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), {
      orderId: 'o1',
      eventType: 'STATUS_CHANGED',
      fromStatus: 'PENDING',
      toStatus: 'CANCELLED',
      actorUserId: null,
      description: 'Estado: Cancelado (el pago no se aprobó a tiempo)',
    })
    expect(hooks.statusChanged).toHaveBeenCalledWith(manager, {
      orderId: 'o1',
      from: 'PENDING',
      to: 'CANCELLED',
      actorUserId: null,
      reason: 'PAYMENT_EXPIRED',
    })
    expect(applied.statusChanged).toMatchObject({ actorRole: 'SYSTEM', reason: 'PAYMENT_EXPIRED' })
  })

  it('un pedido ajeno o inexistente es 404', async () => {
    const { service } = setup(null)
    await expect(
      service.transition('o1', 'CONFIRMED', restaurant, { restaurantId: 'r2' }),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' })
  })

  it.each([
    ['CONFIRMED', 'READY', restaurant],
    ['CONFIRMED', 'CANCELLED', customer],
    ['PENDING', 'ON_THE_WAY', restaurant],
    ['PENDING', 'CONFIRMED', customer],
  ] as const)('%s → %s por %s es 409', async (from, to, actor) => {
    const { service, events, manager } = setup(from)
    await expect(service.transition('o1', to, actor, { customerId: 'c1' })).rejects.toMatchObject({
      code: 'ORDER_INVALID_TRANSITION',
    })
    expect(manager.insert).not.toHaveBeenCalled()
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('si otra petición cambió el pedido primero, 409 y nada más', async () => {
    const { service, manager, hooks, events } = setup('PENDING', 0)
    await expect(
      service.transition('o1', 'CANCELLED', customer, { customerId: 'c1' }),
    ).rejects.toMatchObject({ code: 'ORDER_CONCURRENT_UPDATE' })
    expect(manager.insert).not.toHaveBeenCalled()
    expect(hooks.statusChanged).not.toHaveBeenCalled()
    expect(events.emit).not.toHaveBeenCalled()
  })
})
