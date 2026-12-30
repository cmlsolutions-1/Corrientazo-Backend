import type { EntityManager } from 'typeorm'
import type { CreatedOrder } from '../ordering/order-lifecycle.hooks.js'
import { DeliveryLifecycleHooks } from './delivery-lifecycle.hooks.js'
import { DELIVERY_EVENTS } from './events/delivery-events.js'

function managerMock(delivery: { courierId: string | null } | null = null) {
  const execute = vi.fn().mockResolvedValue({ affected: 1 })
  const where = vi.fn().mockReturnValue({ execute })
  const set = vi.fn().mockReturnValue({ where })
  const manager = {
    insert: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    findOne: vi.fn().mockResolvedValue(delivery),
    createQueryBuilder: vi.fn().mockReturnValue({ update: vi.fn().mockReturnValue({ set }) }),
  }
  return { manager, set, where, asManager: manager as unknown as EntityManager }
}

const created = (courierId: string | null): CreatedOrder => ({
  orderId: 'o1',
  restaurantId: 'r1',
  deliveryFee: 4000n,
  courierId,
  destination: {
    cityId: 'c1',
    addressLabel: 'Casa',
    addressLine: 'Cra 1',
    sector: 'Centro',
    reference: '',
    latitude: '4.5',
    longitude: '-75.6',
    distanceKm: 2.345,
    housingType: 'COMPLEX',
    complexName: 'Los Robles',
    tower: '3',
    apartment: '502',
    gateInstructions: null,
  },
})

describe('DeliveryLifecycleHooks', () => {
  const hooks = new DeliveryLifecycleHooks()

  it('crea la entrega asignada, registra el evento y difiere el aviso', async () => {
    const { manager, asManager } = managerMock()
    const deferred = await hooks.ordersCreated(asManager, [created('d1')])
    expect(manager.insert).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        orderId: 'o1',
        courierId: 'd1',
        assignmentStatus: 'ASSIGNED',
        distanceKm: '2.35',
        addressLabel: 'Casa',
      }),
    )
    expect(manager.insert).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ eventType: 'COURIER_ASSIGNED' }),
    )
    expect(deferred).toEqual([expect.objectContaining({ name: DELIVERY_EVENTS.courierAssigned })])
  })

  it('sin domiciliario la entrega queda UNASSIGNED y sin evento', async () => {
    const { manager, asManager } = managerMock()
    expect(await hooks.ordersCreated(asManager, [created(null)])).toEqual([])
    expect(manager.insert).toHaveBeenCalledTimes(1)
    expect(manager.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        courierId: null,
        assignmentStatus: 'UNASSIGNED',
        assignedAt: null,
      }),
    )
  })

  it('en READY genera el QR de recogida una sola vez', async () => {
    const { set, where, asManager } = managerMock()
    await hooks.statusChanged(asManager, {
      orderId: 'o1',
      from: 'PREPARING',
      to: 'READY',
      actorUserId: 'u',
    })
    expect(set).toHaveBeenCalledWith({ pickupQrToken: expect.stringMatching(/^[0-9a-f]{40}$/) })
    expect(where).toHaveBeenCalledWith('order_id = :orderId AND pickup_qr_token IS NULL', {
      orderId: 'o1',
    })
  })

  it.each(['REJECTED', 'CANCELLED'] as const)('%s libera al domiciliario (D-6)', async (to) => {
    const { manager, asManager } = managerMock({ courierId: 'd1' })
    const deferred = await hooks.statusChanged(asManager, {
      orderId: 'o1',
      from: 'PENDING',
      to,
      actorUserId: 'u',
    })
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { orderId: 'o1' },
      expect.objectContaining({ courierId: null, assignmentStatus: 'UNASSIGNED' }),
    )
    expect(deferred).toEqual([
      {
        name: DELIVERY_EVENTS.courierUnassigned,
        payload: expect.objectContaining({ courierId: 'd1', reason: 'ORDER_RELEASED' }),
      },
    ])
  })

  it('sin entrega (pedidos anteriores a la Fase 6) o sin domiciliario no hace nada', async () => {
    for (const delivery of [null, { courierId: null }]) {
      const { manager, asManager } = managerMock(delivery)
      const deferred = await hooks.statusChanged(asManager, {
        orderId: 'o1',
        from: 'PENDING',
        to: 'CANCELLED',
        actorUserId: 'u',
      })
      expect(deferred).toEqual([])
      expect(manager.update).not.toHaveBeenCalled()
    }
  })

  it('otras transiciones no tocan la entrega', async () => {
    const { manager, asManager } = managerMock()
    await hooks.statusChanged(asManager, {
      orderId: 'o1',
      from: 'PENDING',
      to: 'CONFIRMED',
      actorUserId: 'u',
    })
    expect(manager.createQueryBuilder).not.toHaveBeenCalled()
    expect(manager.findOne).not.toHaveBeenCalled()
  })
})
