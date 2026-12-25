import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import { FINANCE_EVENTS, PayoutPaidEvent } from '../finance/events/finance-events.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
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
} from '../logistics/events/delivery-events.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import {
  ORDER_EVENTS,
  OrderCreatedEvent,
  OrderStatusChangedEvent,
} from '../ordering/events/order-events.js'
import {
  CheckoutPaymentApprovedEvent,
  CheckoutPaymentNotApprovedEvent,
  PAYMENT_EVENTS,
} from '../payments/events/payment-events.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import {
  NotificationMessages as Messages,
  statusChangeRecipients,
} from './notification-messages.js'
import { type NotificationDraft, NotificationsService } from './notifications.service.js'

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

  @OnEvent(ORDER_EVENTS.created)
  onOrderCreated(event: OrderCreatedEvent): Promise<void> {
    return this.safely(ORDER_EVENTS.created, event.orderId, async () => {
      const owner = await this.restaurantOwner(event.restaurantId)
      if (!owner) return []
      const courier = await this.assignedCourier(event.orderId)
      const message = Messages.orderCreated(event.orderNumber, courier?.user?.fullName ?? null)
      return [{ userId: owner, orderId: event.orderId, message }]
    })
  }

  @OnEvent(ORDER_EVENTS.statusChanged)
  onStatusChanged(event: OrderStatusChangedEvent): Promise<void> {
    return this.safely(ORDER_EVENTS.statusChanged, event.orderId, async () => {
      const message = Messages.statusChanged(event.orderNumber, event.to)
      const drafts: NotificationDraft[] = []
      for (const recipient of statusChangeRecipients(event.to, event.actorRole)) {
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
      const [userId, orderNumber] = await Promise.all([
        this.courierUser(event.courierId),
        this.orderNumber(event.orderId),
      ])
      if (!userId || !orderNumber) return []
      const message = Messages.courierAssigned(orderNumber, event.source)
      return [{ userId, orderId: event.orderId, message }]
    })
  }

  @OnEvent(DELIVERY_EVENTS.courierUnassigned)
  onCourierUnassigned(event: CourierUnassignedEvent): Promise<void> {
    return this.safely(DELIVERY_EVENTS.courierUnassigned, event.orderId, async () => {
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
        this.dataSource.getRepository(AppUser).find({
          select: { id: true },
          where: { role: 'SUPERADMIN', active: true },
        }),
      ])
      if (!orderNumber) return []
      const label = FAILURE_REASON_LABEL[event.reason as FailureReason] ?? event.reason
      const message = Messages.deliveryFailed(orderNumber, label)
      const recipients = new Set([event.customerId, owner, ...admins.map((admin) => admin.id)])
      return [...recipients]
        .filter((userId): userId is string => Boolean(userId))
        .map((userId) => ({ userId, orderId: event.orderId, message }))
    })
  }

  @OnEvent(PAYMENT_EVENTS.checkoutApproved)
  onPaymentApproved(event: CheckoutPaymentApprovedEvent): Promise<void> {
    return this.safely(PAYMENT_EVENTS.checkoutApproved, event.checkoutId, () =>
      this.perOrderOfCheckout(event.checkoutId, Messages.paymentApproved),
    )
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

  // ---- Destinatarios ----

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
