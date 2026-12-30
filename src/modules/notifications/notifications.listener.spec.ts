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
  ChatMessageSentEvent,
  DeliveryNeedsCourierEvent,
} from '../logistics/events/delivery-events.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { AccountSuspendedEvent } from '../identity/events/account-events.js'
import { OrderStatusChangedEvent } from '../ordering/events/order-events.js'
import { RestaurantSuspendedEvent } from '../restaurants/events/restaurant-events.js'
import { ReviewCreatedEvent } from '../reviews/events/review-events.js'
import {
  CheckoutPaymentApprovedEvent,
  CheckoutPaymentNotApprovedEvent,
} from '../payments/events/payment-events.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import { NotificationsListener } from './notifications.listener.js'
import type { NotificationsService } from './notifications.service.js'

const ORDER = {
  id: 'o1',
  orderNumber: 'COR-1',
  restaurantId: 'r1',
  customerId: 'c1',
  status: 'CONFIRMED',
  restaurant: { id: 'r1', name: 'Cocina de Doña María' },
}

function setup(activeOrderNumbers: string[] = ['COR-7', 'COR-8']) {
  const queryBuilder = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    getRawMany: vi.fn().mockResolvedValue(activeOrderNumbers.map((number) => ({ number }))),
  }
  const repos = new Map<unknown, Record<string, ReturnType<typeof vi.fn>>>([
    [
      Restaurant,
      {
        findOne: vi
          .fn()
          .mockResolvedValue({ id: 'r1', ownerUserId: 'owner', name: 'Cocina de Doña María' }),
      },
    ],
    [Courier, { findOne: vi.fn().mockResolvedValue({ id: 'd1', userId: 'courier-user' }) }],
    [
      Delivery,
      {
        findOne: vi.fn().mockResolvedValue({
          orderId: 'o1',
          courierId: 'd1',
          courier: { id: 'd1', userId: 'courier-user', user: { fullName: 'Juan David' } },
        }),
      },
    ],
    [
      CustomerOrder,
      {
        findOne: vi.fn().mockResolvedValue(ORDER),
        find: vi.fn().mockResolvedValue([ORDER, { ...ORDER, id: 'o2', orderNumber: 'COR-2' }]),
        createQueryBuilder: vi.fn(() => queryBuilder),
      },
    ],
    [
      AppUser,
      {
        find: vi.fn().mockResolvedValue([{ id: 'admin1' }, { id: 'admin2' }]),
        findOne: vi.fn().mockResolvedValue({ id: 'u9', fullName: 'Juan David' }),
      },
    ],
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
  it('pago aprobado → cliente y, de los pedidos vivos, pedido nuevo al restaurante (D-15)', async () => {
    const { listener, notify } = setup()
    await listener.onPaymentApproved(
      new CheckoutPaymentApprovedEvent('chk', 'tx', 'WEBHOOK', [
        { orderId: 'o1', released: false },
        { orderId: 'o2', released: true },
      ]),
    )
    expect(drafts(notify)).toEqual([
      { userId: 'c1', orderId: 'o1', message: 'COR-1: pago aprobado.' },
      {
        userId: 'owner',
        orderId: 'o1',
        message: 'Nuevo pedido COR-1; domiciliario asignado: Juan David.',
      },
      { userId: 'c1', orderId: 'o2', message: 'COR-2: pago aprobado.' },
    ])
  })

  it('un cobro duplicado (sin pedidos que aprobar) no avisa a nadie', async () => {
    const { listener, notify } = setup()
    await listener.onPaymentApproved(new CheckoutPaymentApprovedEvent('chk', 'tx', 'WEBHOOK'))
    expect(drafts(notify)).toEqual([])
  })

  it('cancelación por pago vencido → solo el cliente, con el motivo (D-12)', async () => {
    const { listener, notify } = setup()
    await listener.onStatusChanged(
      new OrderStatusChangedEvent(
        'o1',
        'COR-1',
        'c1',
        'r1',
        'PENDING',
        'CANCELLED',
        null,
        'SYSTEM',
        'PAYMENT_EXPIRED',
      ),
    )
    expect(drafts(notify)).toEqual([
      {
        userId: 'c1',
        orderId: 'o1',
        message:
          'COR-1: Cancelado. El pago no se aprobó a tiempo; si aún lo quieres, haz una compra nueva.',
      },
    ])
  })

  it('rechazo de asignación: no se avisa a quien rechazó; sin candidato, a los superadmins', async () => {
    const { listener, notify } = setup()
    await listener.onCourierUnassigned(new CourierUnassignedEvent('o1', 'd1', 'REJECTED'))
    await listener.onNeedsCourier(new DeliveryNeedsCourierEvent('o1'))
    const message =
      'COR-1: el domiciliario rechazó la asignación y no hay otro disponible. Asígnalo manualmente.'
    expect(allDrafts(notify)).toEqual([
      [],
      [
        { userId: 'admin1', orderId: 'o1', message },
        { userId: 'admin2', orderId: 'o1', message },
      ],
    ])
  })

  it('reseña nueva → restaurante (D-26)', async () => {
    const { listener, notify } = setup()
    await listener.onReviewCreated(new ReviewCreatedEvent('rv1', 'o1', 'r1', 4))
    expect(drafts(notify)).toEqual([
      {
        userId: 'owner',
        orderId: 'o1',
        message: 'COR-1: recibiste una reseña nueva (comida: 4 de 5).',
      },
    ])
  })

  it('suspensión con pedidos en curso → superadmins con la lista (D-20)', async () => {
    const { listener, notify } = setup()
    await listener.onAccountSuspended(new AccountSuspendedEvent('u9', 'COURIER', 'admin1'))
    await listener.onRestaurantSuspended(new RestaurantSuspendedEvent('r1', 'admin1'))
    const [account, restaurant] = allDrafts(notify)
    expect(account).toEqual(
      ['admin1', 'admin2'].map((userId) => ({
        userId,
        orderId: null,
        message:
          'Se suspendió la cuenta de Juan David (domiciliario) con pedidos en curso: COR-7, ' +
          'COR-8. No se cancelaron; reasígnalos o gestiónalos.',
      })),
    )
    expect(restaurant).toHaveLength(2)
    expect((restaurant[0] as { message: string }).message).toContain(
      'el restaurante Cocina de Doña María',
    )
  })

  it('suspensión sin pedidos en curso: no se avisa', async () => {
    const { listener, notify } = setup([])
    await listener.onAccountSuspended(new AccountSuspendedEvent('u9', 'CUSTOMER', 'admin1'))
    expect(drafts(notify)).toEqual([])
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

  it('READY → cliente y domiciliario asignado, con dónde recogerlo', async () => {
    const { listener, notify } = setup()
    await listener.onStatusChanged(
      new OrderStatusChangedEvent(
        'o1',
        'COR-1',
        'c1',
        'r1',
        'PREPARING',
        'READY',
        'owner',
        'RESTAURANT',
      ),
    )
    expect(drafts(notify)).toEqual([
      { userId: 'c1', orderId: 'o1', message: 'COR-1: Listo para recoger' },
      {
        userId: 'courier-user',
        orderId: 'o1',
        message: 'COR-1 está listo. Ya puedes recogerlo en Cocina de Doña María.',
      },
    ])
  })

  it('READY sin domiciliario asignado: solo el cliente', async () => {
    const { listener, notify, repos } = setup()
    repos.get(Delivery)!.findOne.mockResolvedValue({ orderId: 'o1', courierId: null })
    await listener.onStatusChanged(
      new OrderStatusChangedEvent(
        'o1',
        'COR-1',
        'c1',
        'r1',
        'PREPARING',
        'READY',
        'owner',
        'RESTAURANT',
      ),
    )
    expect(drafts(notify)).toEqual([
      { userId: 'c1', orderId: 'o1', message: 'COR-1: Listo para recoger' },
    ])
  })

  it('asignado con el pedido ya listo: el aviso dice dónde recogerlo', async () => {
    const { listener, notify, repos } = setup()
    repos.get(CustomerOrder)!.findOne.mockResolvedValue({ ...ORDER, status: 'READY' })
    await listener.onCourierAssigned(new CourierAssignedEvent('o1', 'd1', 'AUTO'))
    expect(drafts(notify)).toEqual([
      {
        userId: 'courier-user',
        orderId: 'o1',
        message:
          'Te asignamos automáticamente el pedido COR-1. Ya está listo: recógelo en Cocina de Doña María.',
      },
    ])
  })

  it('mensaje de chat → el otro participante; el texto libre no va en el aviso', async () => {
    const { listener, notify } = setup()
    await listener.onChatMessage(new ChatMessageSentEvent('o1', '7', 'c1', 'COURIER', 'Ya llegué'))
    await listener.onChatMessage(
      new ChatMessageSentEvent('o1', '8', 'courier-user', 'CUSTOMER', null),
    )
    expect(allDrafts(notify)).toEqual([
      [{ userId: 'c1', orderId: 'o1', message: 'COR-1: tu domiciliario escribió «Ya llegué».' }],
      [
        {
          userId: 'courier-user',
          orderId: 'o1',
          message: 'COR-1: tienes un mensaje nuevo del cliente.',
        },
      ],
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

  it('pago no aprobado → cliente, un aviso por pedido de la compra', async () => {
    const { listener, notify } = setup()
    await listener.onPaymentNotApproved(
      new CheckoutPaymentNotApprovedEvent('chk', 'tx', 'DECLINED'),
    )
    expect(allDrafts(notify)).toEqual([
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
      listener.onReviewCreated(new ReviewCreatedEvent('rv1', 'o1', 'r1', 5)),
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'review.created', subjectId: 'o1', error: 'db caída' }),
    )
    error.mockRestore()
  })
})
