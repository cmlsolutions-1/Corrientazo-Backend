import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { ORDER_EVENTS, OrderCreatedEvent, OrderStatusChangedEvent } from './order-events.js'

/**
 * Oyente mínimo: deja constancia en el log (solo identificadores y estados, sin datos personales).
 * Las notificaciones al restaurante, al cliente y al domiciliario son de la Fase 8.
 */
@Injectable()
export class OrderEventsLogListener {
  private readonly logger = new Logger('OrderEvents')

  @OnEvent(ORDER_EVENTS.created)
  onCreated(event: OrderCreatedEvent): void {
    this.logger.log({
      msg: 'Pedido creado',
      orderId: event.orderId,
      orderNumber: event.orderNumber,
      checkoutId: event.checkoutId,
      restaurantId: event.restaurantId,
    })
  }

  @OnEvent(ORDER_EVENTS.statusChanged)
  onStatusChanged(event: OrderStatusChangedEvent): void {
    this.logger.log({
      msg: 'Estado del pedido actualizado',
      orderId: event.orderId,
      orderNumber: event.orderNumber,
      from: event.from,
      to: event.to,
      actorRole: event.actorRole,
    })
  }
}
