import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import { CourierProfileService } from '../courier/courier-profile.service.js'
import { Courier } from '../entities/courier.entity.js'
import { DeliveryCallAttempt } from '../entities/delivery-call-attempt.entity.js'
import { Delivery } from '../entities/delivery.entity.js'
import { type ChatAuthorRole, OrderChatMessage } from '../entities/order-chat-message.entity.js'
import { ChatMessageSentEvent, DELIVERY_EVENTS } from '../events/delivery-events.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { ChatRateLimiter } from './chat-rate-limiter.js'
import { chatWindow, QUICK_REPLIES, quickReplyText, type ChatWindow } from './chat-rules.js'
import type {
  ChatMessageDto,
  ChatPageDto,
  ChatMessagesQueryDto,
  SendChatMessageDto,
} from './chat.dto.js'

/** Quién consulta el chat: el cliente del pedido o el domiciliario asignado ahora. */
export interface ChatParticipant {
  userId: string
  role: ChatAuthorRole
}

interface Access {
  order: CustomerOrder
  delivery: Delivery
  window: ChatWindow
  /** Usuario del otro participante (null si el pedido ya no tiene domiciliario). */
  counterpartUserId: string | null
}

type Reader = ChatParticipant | { userId: string; role: 'SUPERADMIN' }

/**
 * Chat del pedido entre el cliente y el domiciliario asignado (Fase 11, bloque B), por sondeo.
 * - Se abre al verificar la recogida y se cierra (solo lectura) al terminar el pedido.
 * - Solo el domiciliario asignado ahora: si se reasigna, el anterior deja de verlo (404).
 * - El restaurante no lo ve; el admin solo si hay una entrega no completada o una novedad del
 *   domiciliario mientras llevaba el pedido (el caso completo es del bloque C).
 * Todo se valida aquí, no en la interfaz.
 */
@Injectable()
export class OrderChatService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly profiles: CourierProfileService,
    private readonly limiter: ChatRateLimiter,
    private readonly events: EventEmitter2,
  ) {}

  async list(
    participant: ChatParticipant,
    orderId: string,
    query: ChatMessagesQueryDto,
  ): Promise<ChatPageDto> {
    const access = await this.access(this.dataSource.manager, participant, orderId)
    return this.page(access, participant, query)
  }

  async adminList(adminUserId: string, orderId: string, query: ChatMessagesQueryDto) {
    const delivery = await this.dataSource.manager.findOne(Delivery, { where: { orderId } })
    const order = await this.dataSource.manager.findOne(CustomerOrder, { where: { id: orderId } })
    if (!delivery || !order) throw OrderingErrors.orderNotFound()
    if (!(await this.adminMayRead(delivery))) throw LogisticsErrors.chatAdminNotAllowed()
    const window = chatWindow(order.status, delivery.pickedUpAt)
    if (window === 'NOT_OPEN') throw LogisticsErrors.chatNotOpen()
    const access: Access = { order, delivery, window, counterpartUserId: null }
    return this.page(access, { userId: adminUserId, role: 'SUPERADMIN' }, query)
  }

  async send(
    participant: ChatParticipant,
    orderId: string,
    dto: SendChatMessageDto,
  ): Promise<ChatMessageDto> {
    const content = this.content(participant.role, dto)
    // Antes de la transacción: un abuso no llega a bloquear filas.
    const precheck = await this.access(this.dataSource.manager, participant, orderId)
    if (precheck.window !== 'OPEN') throw this.closedError(precheck.window)
    this.limiter.consume(participant.userId, orderId)

    const { message, recipient } = await this.dataSource.transaction(async (manager) => {
      // FOR SHARE de la entrega: la recogida, la entrega y la reasignación la bloquean FOR UPDATE,
      // así el mensaje no entra con un domiciliario o un estado que ya cambiaron.
      await manager.query('SELECT 1 FROM delivery WHERE order_id = $1 FOR SHARE', [orderId])
      const access = await this.access(manager, participant, orderId)
      if (access.window !== 'OPEN') throw this.closedError(access.window)
      const inserted = await manager.insert(OrderChatMessage, {
        orderId,
        authorUserId: participant.userId,
        authorRole: participant.role,
        quickReply: content.quickReply,
        body: content.body,
      })
      const id = String((inserted.identifiers[0] as { id: string | number }).id)
      const saved = await manager.findOneOrFail(OrderChatMessage, {
        where: { id },
        relations: { author: true },
      })
      return { message: saved, recipient: access.counterpartUserId }
    })
    if (recipient) {
      this.events.emit(
        DELIVERY_EVENTS.chatMessage,
        new ChatMessageSentEvent(
          orderId,
          message.id,
          recipient,
          participant.role,
          content.quickReply ? content.body : null,
        ),
      )
    }
    return toMessageDto(message, participant.userId)
  }

  /** Marca como leído hasta el último mensaje actual del pedido. */
  async markRead(participant: ChatParticipant, orderId: string): Promise<{ unreadCount: number }> {
    await this.access(this.dataSource.manager, participant, orderId)
    await this.dataSource.query(
      `INSERT INTO order_chat_read (order_id, user_id, last_read_message_id)
       SELECT $1, $2, max(id) FROM order_chat_message WHERE order_id = $1 HAVING max(id) IS NOT NULL
       ON CONFLICT (order_id, user_id) DO UPDATE
         SET last_read_message_id = GREATEST(order_chat_read.last_read_message_id,
                                             EXCLUDED.last_read_message_id),
             updated_at = now()`,
      [orderId, participant.userId],
    )
    return { unreadCount: 0 }
  }

  async unreadCount(
    participant: ChatParticipant,
    orderId: string,
  ): Promise<{ unreadCount: number }> {
    await this.access(this.dataSource.manager, participant, orderId)
    return { unreadCount: await this.unread(orderId, participant.userId) }
  }

  /**
   * "Llamar al cliente": queda la constancia (quién y cuándo) para el bloque C. Solo con la
   * ventana abierta, como el teléfono.
   */
  async recordCall(courierUserId: string, orderId: string): Promise<{ attemptedAt: string }> {
    const participant: ChatParticipant = { userId: courierUserId, role: 'COURIER' }
    const access = await this.access(this.dataSource.manager, participant, orderId)
    if (access.window !== 'OPEN') throw this.closedError(access.window)
    const inserted = await this.dataSource.manager.insert(DeliveryCallAttempt, {
      orderId,
      courierId: access.delivery.courierId!,
    })
    const attemptedAt = (inserted.generatedMaps[0] as { attemptedAt?: Date }).attemptedAt
    return { attemptedAt: (attemptedAt ?? new Date()).toISOString() }
  }

  private async access(
    manager: EntityManager,
    participant: ChatParticipant,
    orderId: string,
  ): Promise<Access> {
    let order: CustomerOrder | null
    let delivery: Delivery | null
    if (participant.role === 'CUSTOMER') {
      order = await manager.findOne(CustomerOrder, {
        where: { id: orderId, customerId: participant.userId },
      })
      delivery = order ? await manager.findOne(Delivery, { where: { orderId } }) : null
      if (!order || !delivery) throw OrderingErrors.orderNotFound()
    } else {
      const courier = await this.profiles.courierOf(participant.userId)
      delivery = await manager.findOne(Delivery, { where: { orderId, courierId: courier.id } })
      order = delivery ? await manager.findOne(CustomerOrder, { where: { id: orderId } }) : null
      if (!order || !delivery) throw LogisticsErrors.deliveryNotFound()
    }
    const window = chatWindow(order.status, delivery.pickedUpAt)
    if (window === 'NOT_OPEN') throw LogisticsErrors.chatNotOpen()
    return {
      order,
      delivery,
      window,
      counterpartUserId:
        participant.role === 'CUSTOMER'
          ? await this.courierUser(manager, delivery.courierId)
          : order.customerId,
    }
  }

  private async page(
    access: Access,
    reader: Reader,
    query: ChatMessagesQueryDto,
  ): Promise<ChatPageDto> {
    const qb = this.dataSource.manager
      .createQueryBuilder(OrderChatMessage, 'm')
      .innerJoinAndSelect('m.author', 'a')
      .where('m.order_id = :orderId', { orderId: access.order.id })
      .orderBy('m.id', 'ASC')
      .take(query.limit + 1)
    if (query.after) qb.andWhere('m.id > :after', { after: query.after })
    const rows = await qb.getMany()
    const hasMore = rows.length > query.limit
    const items = rows.slice(0, query.limit).map((row) => toMessageDto(row, reader.userId))
    const participant = reader.role !== 'SUPERADMIN'
    const replies: Record<string, string> = participant ? QUICK_REPLIES[reader.role] : {}
    return {
      items,
      nextAfter: items.at(-1)?.id ?? query.after ?? null,
      hasMore,
      window: access.window === 'OPEN' ? 'OPEN' : 'CLOSED',
      canWrite: participant && access.window === 'OPEN',
      unreadCount: participant ? await this.unread(access.order.id, reader.userId) : 0,
      quickReplies: Object.entries(replies).map(([code, text]) => ({ code, text })),
    }
  }

  private async unread(orderId: string, userId: string): Promise<number> {
    const [row] = await this.dataSource.query<Array<{ n: string }>>(
      `SELECT count(*) AS n FROM order_chat_message m
       WHERE m.order_id = $1 AND m.author_user_id <> $2
         AND m.id > COALESCE((SELECT last_read_message_id FROM order_chat_read
                              WHERE order_id = $1 AND user_id = $2), 0)`,
      [orderId, userId],
    )
    return Number(row.n)
  }

  /**
   * Conservador hasta el bloque C: hay un NO_RECIBIDO, o el domiciliario asignado reportó una
   * novedad entre la recogida y el cierre de la entrega.
   */
  private async adminMayRead(delivery: Delivery): Promise<boolean> {
    if (delivery.failedAt) return true
    if (!delivery.courierId || !delivery.pickedUpAt) return false
    const [row] = await this.dataSource.query<Array<{ found: boolean }>>(
      `SELECT EXISTS (
         SELECT 1 FROM courier_incident ci
         WHERE ci.courier_id = $1 AND ci.reported_at >= $2
           AND ci.reported_at <= COALESCE($3::timestamptz, now())) AS found`,
      [delivery.courierId, delivery.pickedUpAt, delivery.deliveredAt],
    )
    return row.found
  }

  private content(role: ChatAuthorRole, dto: SendChatMessageDto) {
    const text = dto.text ?? ''
    if ((dto.quickReply === undefined) === (text.length === 0)) {
      throw LogisticsErrors.chatMessageRequired()
    }
    if (dto.quickReply !== undefined) {
      const body = quickReplyText(role, dto.quickReply)
      if (!body) throw LogisticsErrors.quickReplyNotAllowed()
      return { quickReply: dto.quickReply, body }
    }
    return { quickReply: null, body: text }
  }

  private closedError(window: ChatWindow) {
    return window === 'NOT_OPEN' ? LogisticsErrors.chatNotOpen() : LogisticsErrors.chatClosed()
  }

  private async courierUser(manager: EntityManager, courierId: string | null) {
    if (!courierId) return null
    const courier = await manager.findOne(Courier, {
      select: { id: true, userId: true },
      where: { id: courierId },
    })
    return courier?.userId ?? null
  }
}

function toMessageDto(message: OrderChatMessage, readerUserId: string): ChatMessageDto {
  return {
    id: String(message.id),
    author: { role: message.authorRole, name: message.author?.fullName ?? '' },
    mine: message.authorUserId === readerUserId,
    quickReply: message.quickReply,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  }
}
