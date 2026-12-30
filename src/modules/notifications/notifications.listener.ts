import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, In } from 'typeorm'
import { FINANCE_EVENTS, PayoutPaidEvent } from '../finance/events/finance-events.js'
import { AppUser, type UserRole } from '../identity/entities/app-user.entity.js'
import { ACCOUNT_EVENTS, AccountSuspendedEvent } from '../identity/events/account-events.js'
import { Courier } from '../logistics/entities/courier.entity.js'
import {
  Delivery,
  FAILURE_REASON_LABEL,
  type FailureReason,
} from '../logistics/entities/delivery.entity.js'
import {
  CourierAssignedEvent,
  CourierUnassignedEvent,
  DELIVERY_EVENTS,
  DeliveryFailedEvent,
  ChatMessageSentEvent,
  DeliveryNeedsCourierEvent,
} from '../logistics/events/delivery-events.js'
import { ACTIVE_ORDER_STATUSES, CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { ORDER_EVENTS, OrderStatusChangedEvent } from '../ordering/events/order-events.js'
import {
  CheckoutPaymentApprovedEvent,
  CheckoutPaymentNotApprovedEvent,
  PAYMENT_EVENTS,
} from '../payments/events/payment-events.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import {
  RESTAURANT_EVENTS,
  RestaurantSuspendedEvent,
} from '../restaurants/events/restaurant-events.js'
import { REVIEW_EVENTS, ReviewCreatedEvent } from '../reviews/events/review-events.js'
import {
  NotificationMessages as Messages,
  statusChangeRecipients,
} from './notification-messages.js'
import { type NotificationDraft, NotificationsService } from './notifications.service.js'

const ROLE_LABEL: Record<UserRole, string> = {
  CUSTOMER: 'cliente',
  RESTAURANT: 'restaurante',
  COURIER: 'domiciliario',
  SUPERADMIN: 'superadministrador',
}

/**
 * Convierte los eventos de dominio en avisos persistentes. Los eventos se emiten después del
 * commit, así que un fallo aquí nunca revierte el pedido, el pago ni la entrega: se registra en el
 * log (solo identificadores) y el flujo sigue. Sin push, correo ni websockets: el frontend consulta
 * `GET /notifications`.
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger('Notifications')

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  @OnEvent(ORDER_EVENTS.statusChanged)
  onStatusChanged(event: OrderStatusChangedEvent): Promise<void> {
    return this.safely(ORDER_EVENTS.statusChanged, event.orderId, async () => {
      const message = Messages.statusChanged(event.orderNumber, event.to, event.reason)
      const drafts: NotificationDraft[] = []
      for (const recipient of statusChangeRecipients(event.to, event.actorRole)) {
        if (recipient === 'COURIER') {
          const ready = await this.readyNotice(event.orderId, event.orderNumber)
          if (ready) drafts.push(ready)
          continue
        }
        const userId =
          recipient === 'CUSTOMER'
            ? event.customerId
            : await this.restaurantOwner(event.restaurantId)
        if (userId) drafts.push({ userId, orderId: event.orderId, message })
      }
      return drafts
    })
  }

  @OnEvent(DELIVERY_EVENTS.courierAssigned)
  onCourierAssigned(event: CourierAssignedEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.courierAssigned, event.orderId, async () => {
      const [userId, order] = await Promise.all([
        this.courierUser(event.courierId),
        this.dataSource.getRepository(CustomerOrder).findOne({
          select: {
            id: true,
            orderNumber: true,
            status: true,
            restaurant: { id: true, name: true },
          },
          where: { id: event.orderId },
          relations: { restaurant: true },
        }),
      ])
      if (!userId || !order) return []
      const readyAt = order.status === 'READY' ? (order.restaurant?.name ?? null) : null
      const message = Messages.courierAssigned(order.orderNumber, event.source, readyAt)
      return [{ userId, orderId: event.orderId, message }]
    })
  }

  @OnEvent(DELIVERY_EVENTS.courierUnassigned)
  onCourierUnassigned(event: CourierUnassignedEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.courierUnassigned, event.orderId, async () => {
      // D-5: quien rechazó no recibe aviso de lo que hizo él mismo.
      if (event.reason === 'REJECTED') return []
      const [userId, orderNumber] = await Promise.all([
        this.courierUser(event.courierId),
        this.orderNumber(event.orderId),
      ])
      if (!userId || !orderNumber) return []
      return [{ userId, orderId: event.orderId, message: Messages.courierUnassigned(orderNumber) }]
    })
  }

  /** NO_RECIBIDO: cliente, restaurante y superadmins activos, como el frontend. */
  @OnEvent(DELIVERY_EVENTS.failed)
  onDeliveryFailed(event: DeliveryFailedEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.failed, event.orderId, async () => {
      const [owner, orderNumber, admins] = await Promise.all([
        this.restaurantOwner(event.restaurantId),
        this.orderNumber(event.orderId),
        this.superadmins(),
      ])
      if (!orderNumber) return []
      const label = FAILURE_REASON_LABEL[event.reason as FailureReason] ?? event.reason
      const message = Messages.deliveryFailed(orderNumber, label)
      const recipients = new Set([event.customerId, owner, ...admins])
      return [...recipients]
        .filter((userId): userId is string => Boolean(userId))
        .map((userId) => ({ userId, orderId: event.orderId, message }))
    })
  }

  /** D-5: nadie más pudo tomar el pedido; los superadmins lo asignan a mano. */
  @OnEvent(DELIVERY_EVENTS.needsCourier)
  onNeedsCourier(event: DeliveryNeedsCourierEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.needsCourier, event.orderId, async () => {
      const orderNumber = await this.orderNumber(event.orderId)
      if (!orderNumber) return []
      const message = Messages.needsCourier(orderNumber)
      return (await this.superadmins()).map((userId) => ({
        userId,
        orderId: event.orderId,
        message,
      }))
    })
  }

  /**
   * Pago aprobado: "pago aprobado" al cliente por cada pedido que quedó pagado y, de los que siguen
   * vivos, el aviso de pedido nuevo al restaurante (D-15: no se avisa al crearse sin pagar).
   */
  @OnEvent(PAYMENT_EVENTS.checkoutApproved)
  onPaymentApproved(event: CheckoutPaymentApprovedEvent): Promise<void> {
    return this.safely(PAYMENT_EVENTS.checkoutApproved, event.checkoutId, async () => {
      if (!event.orders.length) return []
      const orders = await this.dataSource.getRepository(CustomerOrder).find({
        select: { id: true, orderNumber: true, customerId: true, restaurantId: true },
        where: { id: In(event.orders.map((order) => order.orderId)) },
        order: { orderNumber: 'ASC' },
      })
      const drafts: NotificationDraft[] = []
      for (const order of orders) {
        drafts.push({
          userId: order.customerId,
          orderId: order.id,
          message: Messages.paymentApproved(order.orderNumber),
        })
        if (event.orders.find((item) => item.orderId === order.id)?.released) continue
        const owner = await this.restaurantOwner(order.restaurantId)
        if (!owner) continue
        const courier = await this.assignedCourier(order.id)
        drafts.push({
          userId: owner,
          orderId: order.id,
          message: Messages.orderCreated(order.orderNumber, courier?.user?.fullName ?? null),
        })
      }
      return drafts
    })
  }

  @OnEvent(PAYMENT_EVENTS.checkoutNotApproved)
  onPaymentNotApproved(event: CheckoutPaymentNotApprovedEvent): Promise<void> {
    return this.safely(PAYMENT_EVENTS.checkoutNotApproved, event.checkoutId, () =>
      this.perOrderOfCheckout(event.checkoutId, Messages.paymentNotApproved),
    )
  }

  @OnEvent(FINANCE_EVENTS.payoutPaid)
  onPayoutPaid(event: PayoutPaidEvent): Promise<void> {
    return this.safely(FINANCE_EVENTS.payoutPaid, event.orderId, async () => {
      const order = await this.dataSource.getRepository(CustomerOrder).findOne({
        select: { id: true, orderNumber: true, restaurantId: true },
        where: { id: event.orderId },
      })
      if (!order) return []
      const userId =
        event.beneficiaryType === 'RESTAURANT'
          ? await this.restaurantOwner(order.restaurantId)
          : (await this.assignedCourier(order.id))?.userId
      if (!userId) return []
      return [{ userId, orderId: order.id, message: Messages.payoutPaid(order.orderNumber) }]
    })
  }

  /** Chat del pedido: un aviso por mensaje al otro participante (el límite por minuto lo acota). */
  @OnEvent(DELIVERY_EVENTS.chatMessage)
  onChatMessage(event: ChatMessageSentEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.chatMessage, event.orderId, async () => {
      const orderNumber = await this.orderNumber(event.orderId)
      if (!orderNumber) return []
      const message = Messages.chatMessage(orderNumber, event.authorRole, event.quickReplyText)
      return [{ userId: event.recipientUserId, orderId: event.orderId, message }]
    })
  }

  /** D-26: reseña nueva → restaurante del pedido. */
  @OnEvent(REVIEW_EVENTS.created)
  onReviewCreated(event: ReviewCreatedEvent): Promise<void> {
    return this.safely(REVIEW_EVENTS.created, event.orderId, async () => {
      const [owner, orderNumber] = await Promise.all([
        this.restaurantOwner(event.restaurantId),
        this.orderNumber(event.orderId),
      ])
      if (!owner || !orderNumber) return []
      const message = Messages.reviewReceived(orderNumber, event.foodRating)
      return [{ userId: owner, orderId: event.orderId, message }]
    })
  }

  /** D-20: suspender no cancela nada; los superadmins reciben los pedidos en curso afectados. */
  @OnEvent(ACCOUNT_EVENTS.suspended)
  onAccountSuspended(event: AccountSuspendedEvent): Promise<void> {
    return this.safely(ACCOUNT_EVENTS.suspended, event.userId, async () => {
      const user = await this.dataSource
        .getRepository(AppUser)
        .findOne({ select: { id: true, fullName: true }, where: { id: event.userId } })
      const numbers = await this.activeOrdersOfAccount(event.userId, event.role)
      if (!user || !numbers.length) return []
      const subject = `la cuenta de ${user.fullName} (${ROLE_LABEL[event.role]})`
      return this.toSuperadmins(Messages.suspendedWithOrders(subject, numbers))
    })
  }

  @OnEvent(RESTAURANT_EVENTS.suspended)
  onRestaurantSuspended(event: RestaurantSuspendedEvent): Promise<void> {
    return this.safely(RESTAURANT_EVENTS.suspended, event.restaurantId, async () => {
      const restaurant = await this.dataSource
        .getRepository(Restaurant)
        .findOne({ select: { id: true, name: true }, where: { id: event.restaurantId } })
      const numbers = await this.activeOrderNumbers('o.restaurant_id = :restaurantId', {
        restaurantId: event.restaurantId,
      })
      if (!restaurant || !numbers.length) return []
      const subject = `el restaurante ${restaurant.name}`
      return this.toSuperadmins(Messages.suspendedWithOrders(subject, numbers))
    })
  }

  // ---- Destinatarios ----

  private async superadmins(): Promise<string[]> {
    const admins = await this.dataSource.getRepository(AppUser).find({
      select: { id: true },
      where: { role: 'SUPERADMIN', active: true },
    })
    return admins.map((admin) => admin.id)
  }

  private async toSuperadmins(message: string): Promise<NotificationDraft[]> {
    return (await this.superadmins()).map((userId) => ({ userId, orderId: null, message }))
  }

  private activeOrdersOfAccount(userId: string, role: UserRole): Promise<string[]> {
    if (role === 'CUSTOMER') return this.activeOrderNumbers('o.customer_id = :userId', { userId })
    if (role === 'RESTAURANT') {
      return this.activeOrderNumbers(
        'o.restaurant_id IN (SELECT r.id FROM restaurant r WHERE r.owner_user_id = :userId)',
        { userId },
      )
    }
    if (role === 'COURIER') {
      return this.activeOrderNumbers(
        `o.id IN (SELECT d.order_id FROM delivery d JOIN courier c ON c.id = d.courier_id
                  WHERE c.user_id = :userId)`,
        { userId },
      )
    }
    return Promise.resolve([])
  }

  /** Números de los pedidos no terminales que cumplen `condition`, del más antiguo. */
  private async activeOrderNumbers(
    condition: string,
    params: Record<string, string>,
  ): Promise<string[]> {
    const rows = await this.dataSource
      .getRepository(CustomerOrder)
      .createQueryBuilder('o')
      .select('o.order_number', 'number')
      .where(condition, params)
      .andWhere('o.status IN (:...active)', { active: [...ACTIVE_ORDER_STATUSES] })
      .orderBy('o.created_at', 'ASC')
      .addOrderBy('o.order_number', 'ASC')
      .getRawMany<{ number: string }>()
    return rows.map((row) => row.number)
  }

  private async perOrderOfCheckout(
    checkoutId: string,
    message: (orderNumber: string) => string,
  ): Promise<NotificationDraft[]> {
    const orders = await this.dataSource.getRepository(CustomerOrder).find({
      select: { id: true, orderNumber: true, customerId: true },
      where: { checkoutId },
      order: { orderNumber: 'ASC' },
    })
    return orders.map((order) => ({
      userId: order.customerId,
      orderId: order.id,
      message: message(order.orderNumber),
    }))
  }

  private async restaurantOwner(restaurantId: string): Promise<string | null> {
    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOne({ select: { id: true, ownerUserId: true }, where: { id: restaurantId } })
    return restaurant?.ownerUserId ?? null
  }

  /** "Listo para recoger" al domiciliario asignado ahora (si lo hay), haya aceptado o no. */
  private async readyNotice(
    orderId: string,
    orderNumber: string,
  ): Promise<NotificationDraft | null> {
    const delivery = await this.dataSource.getRepository(Delivery).findOne({
      select: { orderId: true, courierId: true },
      where: { orderId },
    })
    if (!delivery?.courierId) return null
    const [userId, order] = await Promise.all([
      this.courierUser(delivery.courierId),
      this.dataSource.getRepository(CustomerOrder).findOne({
        select: { id: true, restaurant: { id: true, name: true } },
        where: { id: orderId },
        relations: { restaurant: true },
      }),
    ])
    if (!userId || !order?.restaurant) return null
    return { userId, orderId, message: Messages.readyForPickup(orderNumber, order.restaurant.name) }
  }

  private async courierUser(courierId: string): Promise<string | null> {
    const courier = await this.dataSource
      .getRepository(Courier)
      .findOne({ select: { id: true, userId: true }, where: { id: courierId } })
    return courier?.userId ?? null
  }

  private async assignedCourier(orderId: string): Promise<Courier | null> {
    const delivery = await this.dataSource.getRepository(Delivery).findOne({
      where: { orderId },
      relations: { courier: { user: true } },
    })
    return delivery?.courier ?? null
  }

  private async orderNumber(orderId: string): Promise<string | null> {
    const order = await this.dataSource
      .getRepository(CustomerOrder)
      .findOne({ select: { id: true, orderNumber: true }, where: { id: orderId } })
    return order?.orderNumber ?? null
  }

  private async safely(
    event: string,
    subjectId: string,
    build: () => Promise<NotificationDraft[]>,
  ): Promise<void> {
    try {
      await this.notifications.notify(await build())
    } catch (error) {
      this.logger.error({
        msg: 'No se pudo registrar la notificación',
        event,
        subjectId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
