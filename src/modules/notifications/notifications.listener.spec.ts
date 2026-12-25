import { Logger } from '@nestjs/common'
import type { DataSource } from 'typeorm'
import { PayoutPaidEvent } from '../finance/events/finance-events.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
import { Courier } from '../logistics/entities/courier.entity.js'
import { Delivery } from '../logistics/entities/delivery.entity.js'
import {
  CourierAssignedEvent,
  CourierUnassignedEvent,
  DeliveryFailedEvent,
} from '../logistics/events/delivery-events.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { OrderCreatedEvent, OrderStatusChangedEvent } from '../ordering/events/order-events.js'
import {
  CheckoutPaymentApprovedEvent,
  CheckoutPaymentNotApprovedEvent,
} from '../payments/events/payment-events.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import { NotificationsListener } from './notifications.listener.js'
import type { NotificationsService } from './notifications.service.js'

const ORDER = { id: 'o1', orderNumber: 'COR-1', restaurantId: 'r1', customerId: 'c1' }

function setup() {
  const repos = new Map<unknown, Record<string, ReturnType<typeof vi.fn>>>([
    [Restaurant, { findOne: vi.fn().mockResolvedValue({ id: 'r1', ownerUserId: 'owner' }) }],
    [Courier, { findOne: vi.fn().mockResolvedValue({ id: 'd1', userId: 'courier-user' }) }],
    [
      Delivery,
      {
        findOne: vi.fn().mockResolvedValue({
          orderId: 'o1',
          courier: { id: 'd1', userId: 'courier-user', user: { fullName: 'Juan David' } },
        }),
      },
    ],
    [
      CustomerOrder,
      {
        findOne: vi.fn().mockResolvedValue(ORDER),
        find: vi.fn().mockResolvedValue([ORDER, { ...ORDER, id: 'o2', orderNumber: 'COR-2' }]),
      },
    ],
    [AppUser, { find: vi.fn().mockResolvedValue([{ id: 'admin1' }, { id: 'admin2' }]) }],
  ])
  const dataSource = {
    getRepository: (entity: unknown) => repos.get(entity),
  } as unknown as DataSource
  const notify = vi.fn().mockResolvedValue(undefined)
  const service = { notify } as unknown as NotificationsService
  return { listener: new NotificationsListener(dataSource, service), notify, repos }
}

const drafts = (notify: ReturnType<typeof vi.fn>) => notify.mock.calls[0][0] as unknown[]
const allDrafts = (notify: ReturnType<typeof vi.fn>) =>
  notify.mock.calls.map((call) => call[0] as unknown[])

describe('NotificationsListener', () => {
  it('pedido creado → restaurante, con el domiciliario asignado', async () => {
    const { listener, notify } = setup()
    await listener.onOrderCreated(new OrderCreatedEvent('o1', 'COR-1', 'chk', 'c1', 'r1'))
    expect(drafts(notify)).toEqual([
      {
        userId: 'owner',
        orderId: 'o1',
        message: 'Nuevo pedido COR-1; domiciliario asignado: Juan David.',
      },
    ])
  })

  it('cambio de estado del restaurante → cliente', async () => {
    const { listener, notify } = setup()
    await listener.onStatusChanged(
      new OrderStatusChangedEvent(
        'o1',
        'COR-1',
        'c1',
        'r1',
        'CONFIRMED',
        'PREPARING',
        'owner',
        'RESTAURANT',
      ),
    )
    expect(drafts(notify)).toEqual([
      { userId: 'c1', orderId: 'o1', message: 'COR-1: En preparación' },
    ])
  })

  it('cancelación del cliente → restaurante', async () => {
    const { listener, notify } = setup()
    await listener.onStatusChanged(
      new OrderStatusChangedEvent(
        'o1',
        'COR-1',
        'c1',
        'r1',
        'PENDING',
        'CANCELLED',
        'c1',
        'CUSTOMER',
      ),
    )
    expect(drafts(notify)).toEqual([
      { userId: 'owner', orderId: 'o1', message: 'COR-1: Cancelado' },
    ])
  })

  it('asignación y liberación → domiciliario', async () => {
    const { listener, notify } = setup()
    await listener.onCourierAssigned(new CourierAssignedEvent('o1', 'd1', 'ADMIN'))
    await listener.onCourierUnassigned(new CourierUnassignedEvent('o1', 'd1', 'ORDER_RELEASED'))
    expect(allDrafts(notify)).toEqual([
      [{ userId: 'courier-user', orderId: 'o1', message: 'Te asignaron el pedido COR-1' }],
      [
        {
          userId: 'courier-user',
          orderId: 'o1',
          message: 'Ya no tienes asignado el pedido COR-1.',
        },
      ],
    ])
  })

  it('NO_RECIBIDO → cliente, restaurante y superadmins, con el motivo legible', async () => {
    const { listener, notify } = setup()
    await listener.onDeliveryFailed(new DeliveryFailedEvent('o1', 'd1', 'c1', 'r1', 'REFUSED'))
    const message =
      'COR-1: entrega no completada (El cliente rechazó recibir el pedido). Caso pendiente de revisión.'
    expect(drafts(notify)).toEqual(
      ['c1', 'owner', 'admin1', 'admin2'].map((userId) => ({ userId, orderId: 'o1', message })),
    )
  })

  it('pago aprobado o no aprobado → cliente, un aviso por pedido de la compra', async () => {
    const { listener, notify } = setup()
    await listener.onPaymentApproved(new CheckoutPaymentApprovedEvent('chk', 'tx', 'WEBHOOK'))
    await listener.onPaymentNotApproved(
      new CheckoutPaymentNotApprovedEvent('chk', 'tx', 'DECLINED'),
    )
    expect(allDrafts(notify)).toEqual([
      [
        { userId: 'c1', orderId: 'o1', message: 'COR-1: pago aprobado.' },
        { userId: 'c1', orderId: 'o2', message: 'COR-2: pago aprobado.' },
      ],
      [
        { userId: 'c1', orderId: 'o1', message: 'COR-1: el pago no fue aprobado.' },
        { userId: 'c1', orderId: 'o2', message: 'COR-2: el pago no fue aprobado.' },
      ],
    ])
  })

  it('liquidación pagada → el proveedor que corresponde', async () => {
    const { listener, notify } = setup()
    await listener.onPayoutPaid(new PayoutPaidEvent('o1', 'RESTAURANT'))
    await listener.onPayoutPaid(new PayoutPaidEvent('o1', 'COURIER'))
    const message = 'COR-1: Corrientazo registró el pago de tu liquidación.'
    expect(allDrafts(notify)).toEqual([
      [{ userId: 'owner', orderId: 'o1', message }],
      [{ userId: 'courier-user', orderId: 'o1', message }],
    ])
  })

  it('un fallo al guardar se registra en el log y no se propaga', async () => {
    const { listener, notify } = setup()
    notify.mockRejectedValueOnce(new Error('db caída'))
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    await expect(
      listener.onOrderCreated(new OrderCreatedEvent('o1', 'COR-1', 'chk', 'c1', 'r1')),
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'order.created', subjectId: 'o1', error: 'db caída' }),
    )
    error.mockRestore()
  })
})
