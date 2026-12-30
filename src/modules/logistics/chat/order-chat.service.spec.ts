import type { EventEmitter2 } from '@nestjs/event-emitter'
import type { DataSource } from 'typeorm'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import type { CourierProfileService } from '../courier/courier-profile.service.js'
import { Courier } from '../entities/courier.entity.js'
import { Delivery } from '../entities/delivery.entity.js'
import { OrderChatMessage } from '../entities/order-chat-message.entity.js'
import type { ChatRateLimiter } from './chat-rate-limiter.js'
import type { ChatMessagesQueryDto } from './chat.dto.js'
import { OrderChatService } from './order-chat.service.js'

const PICKED = new Date('2026-12-30T17:00:00Z')

function setup(
  options: { status?: string; pickedUpAt?: Date | null; courierId?: string | null } = {},
) {
  const order = { id: 'o1', customerId: 'c1', status: options.status ?? 'ON_THE_WAY' }
  const delivery = {
    orderId: 'o1',
    courierId: options.courierId === undefined ? 'd1' : options.courierId,
    pickedUpAt: options.pickedUpAt === undefined ? PICKED : options.pickedUpAt,
    failedAt: null,
    deliveredAt: null,
  }
  const findOne = vi.fn((entity: unknown, { where }: { where: Record<string, unknown> }) => {
    if (entity === CustomerOrder) {
      return Promise.resolve(where.customerId && where.customerId !== 'c1' ? null : order)
    }
    if (entity === Delivery) {
      return Promise.resolve(
        where.courierId && where.courierId !== delivery.courierId ? null : delivery,
      )
    }
    if (entity === Courier) return Promise.resolve({ id: 'd1', userId: 'courier-user' })
    return Promise.resolve(null)
  })
  const saved = {
    id: '7',
    orderId: 'o1',
    authorUserId: 'courier-user',
    authorRole: 'COURIER',
    quickReply: 'ARRIVED',
    body: 'Ya llegué',
    createdAt: PICKED,
    author: { fullName: 'Juan David' },
  }
  const qb = {
    innerJoinAndSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    take: vi.fn().mockReturnThis(),
    getMany: vi.fn().mockResolvedValue([saved]),
  }
  const manager = {
    findOne,
    createQueryBuilder: vi.fn(() => qb),
    query: vi.fn().mockResolvedValue([]),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: '7' }], generatedMaps: [{}] }),
    findOneOrFail: vi.fn((entity: unknown) =>
      Promise.resolve(entity === OrderChatMessage ? saved : null),
    ),
  }
  const dataSource = {
    manager,
    query: vi.fn().mockResolvedValue([{ n: '0', found: false }]),
    transaction: vi.fn((work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource
  const profiles = {
    courierOf: vi.fn((userId: string) =>
      Promise.resolve({ id: userId === 'courier-user' ? 'd1' : 'd2', userId }),
    ),
  } as unknown as CourierProfileService
  const limiter = { consume: vi.fn() }
  const events = { emit: vi.fn() }
  const service = new OrderChatService(
    dataSource,
    profiles,
    limiter as unknown as ChatRateLimiter,
    events as unknown as EventEmitter2,
  )
  return { service, manager, limiter, events }
}

const courier = { userId: 'courier-user', role: 'COURIER' as const }
const customer = { userId: 'c1', role: 'CUSTOMER' as const }
const query = { limit: 50 } as ChatMessagesQueryDto

describe('OrderChatService', () => {
  it('envía un mensaje rápido del domiciliario y avisa al cliente con su texto', async () => {
    const { service, manager, limiter, events } = setup()
    const message = await service.send(courier, 'o1', { quickReply: 'ARRIVED' })
    expect(message).toMatchObject({ id: '7', mine: true, body: 'Ya llegué' })
    expect(limiter.consume).toHaveBeenCalledWith('courier-user', 'o1')
    expect(manager.insert).toHaveBeenCalledWith(OrderChatMessage, {
      orderId: 'o1',
      authorUserId: 'courier-user',
      authorRole: 'COURIER',
      quickReply: 'ARRIVED',
      body: 'Ya llegué',
    })
    expect(events.emit).toHaveBeenCalledWith(
      'delivery.chat-message',
      expect.objectContaining({ recipientUserId: 'c1', quickReplyText: 'Ya llegué' }),
    )
  })

  it('texto libre: el aviso no lleva el contenido', async () => {
    const { service, events } = setup()
    await service.send(customer, 'o1', { text: 'Torre 3' })
    expect(events.emit).toHaveBeenCalledWith(
      'delivery.chat-message',
      expect.objectContaining({ recipientUserId: 'courier-user', quickReplyText: null }),
    )
  })

  it('valida el contenido: uno de los dos y el mensaje rápido del propio rol', async () => {
    const { service, manager } = setup()
    await expect(service.send(customer, 'o1', {})).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
    await expect(
      service.send(customer, 'o1', { quickReply: 'COMING_DOWN', text: 'hola' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(service.send(customer, 'o1', { quickReply: 'ARRIVED' })).rejects.toMatchObject({
      code: 'QUICK_REPLY_NOT_ALLOWED',
    })
    expect(manager.insert).not.toHaveBeenCalled()
  })

  it('ventanas: antes de recoger 409 CHAT_NOT_OPEN; terminado 409 CHAT_CLOSED sin consumir cupo', async () => {
    const before = setup({ status: 'READY', pickedUpAt: null })
    await expect(before.service.list(customer, 'o1', query)).rejects.toMatchObject({
      code: 'CHAT_NOT_OPEN',
    })
    const after = setup({ status: 'DELIVERED' })
    await expect(after.service.send(courier, 'o1', { text: 'hola' })).rejects.toMatchObject({
      code: 'CHAT_CLOSED',
    })
    expect(after.limiter.consume).not.toHaveBeenCalled()
    const page = await after.service.list(courier, 'o1', query)
    expect(page).toMatchObject({ window: 'CLOSED', canWrite: false, nextAfter: '7' })
    expect(page.items[0]).toMatchObject({
      mine: true,
      author: { role: 'COURIER', name: 'Juan David' },
    })
  })

  it('un domiciliario que ya no es el asignado, u otro cliente, no ven nada (404)', async () => {
    const { service } = setup()
    await expect(
      service.list({ userId: 'other-courier', role: 'COURIER' }, 'o1', query),
    ).rejects.toMatchObject({ code: 'DELIVERY_NOT_FOUND' })
    await expect(
      service.list({ userId: 'c2', role: 'CUSTOMER' }, 'o1', query),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' })
  })

  it('el admin sin entrega fallida ni novedad recibe 403 CHAT_NOT_AVAILABLE', async () => {
    const { service } = setup()
    await expect(service.adminList('admin', 'o1', query)).rejects.toMatchObject({
      code: 'CHAT_NOT_AVAILABLE',
    })
  })

  it('la llamada solo se registra con la ventana abierta', async () => {
    const closed = setup({ status: 'NOT_RECEIVED' })
    await expect(closed.service.recordCall('courier-user', 'o1')).rejects.toMatchObject({
      code: 'CHAT_CLOSED',
    })
    const open = setup()
    await open.service.recordCall('courier-user', 'o1')
    expect(open.manager.insert).toHaveBeenCalledWith(expect.anything(), {
      orderId: 'o1',
      courierId: 'd1',
    })
  })
})
