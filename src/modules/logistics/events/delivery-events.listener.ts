import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import {
  CourierAssignedEvent,
  CourierUnassignedEvent,
  DELIVERY_EVENTS,
  DeliveryFailedEvent,
} from './delivery-events.js'

/**
 * Oyente mínimo: deja constancia en el log (solo identificadores, nunca tokens ni posiciones).
 * Los avisos persistentes los crea `NotificationsListener` (módulo notifications).
 */
@Injectable()
export class DeliveryEventsLogListener {
  private readonly logger = new Logger('DeliveryEvents')

  @OnEvent(DELIVERY_EVENTS.courierAssigned)
  onAssigned(event: CourierAssignedEvent): void {
    this.logger.log({
      msg: 'Domiciliario asignado',
      orderId: event.orderId,
      courierId: event.courierId,
      source: event.source,
    })
  }

  @OnEvent(DELIVERY_EVENTS.courierUnassigned)
  onUnassigned(event: CourierUnassignedEvent): void {
    this.logger.log({
      msg: 'Domiciliario liberado del pedido',
      orderId: event.orderId,
      courierId: event.courierId,
      reason: event.reason,
    })
  }

  @OnEvent(DELIVERY_EVENTS.failed)
  onFailed(event: DeliveryFailedEvent): void {
    this.logger.log({
      msg: 'Entrega no completada: pendiente de revisión',
      orderId: event.orderId,
      courierId: event.courierId,
      restaurantId: event.restaurantId,
      reason: event.reason,
    })
  }
}
