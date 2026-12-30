import { Injectable } from '@nestjs/common'
import { housingOf } from '../customer-account/housing.js'
import type { EntityManager } from 'typeorm'
import { OrderEvent } from '../ordering/entities/order-event.entity.js'
import {
  type CreatedOrder,
  type DeferredEvent,
  OrderLifecycleHooks,
  type OrderStatusChange,
} from '../ordering/order-lifecycle.hooks.js'
import { RELEASING_STATUSES } from '../ordering/order-state-machine.js'
import { Delivery } from './entities/delivery.entity.js'
import {
  CourierAssignedEvent,
  CourierUnassignedEvent,
  DELIVERY_EVENTS,
} from './events/delivery-events.js'
import { newQrToken } from './qr/order-qr.js'

/**
 * Logística dentro de la transacción del pedido (`OrderLifecycleHooks`):
 * - checkout: crea `delivery` con el destino copiado y el domiciliario que eligió
 *   `DispatchService` (bloqueado en la misma transacción). La comisión del domicilio del pedido
 *   ya es la de ese domiciliario.
 * - READY: genera el QR de recogida, que solo ve el restaurante.
 * - REJECTED o CANCELLED (D-6): libera al domiciliario (COURIER_UNASSIGNED) y lo avisa después del
 *   commit.
 */
@Injectable()
export class DeliveryLifecycleHooks extends OrderLifecycleHooks {
  async ordersCreated(
    manager: EntityManager,
    orders: readonly CreatedOrder[],
  ): Promise<DeferredEvent[]> {
    const deferred: DeferredEvent[] = []
    for (const order of orders) {
      const { destination, courierId } = order
      await manager.insert(Delivery, {
        orderId: order.orderId,
        courierId,
        assignmentStatus: courierId ? 'ASSIGNED' : 'UNASSIGNED',
        assignedAt: courierId ? new Date() : null,
        cityId: destination.cityId,
        addressLabel: destination.addressLabel,
        addressLine: destination.addressLine,
        sector: destination.sector,
        reference: destination.reference,
        ...housingOf(destination),
        latitude: destination.latitude,
        longitude: destination.longitude,
        distanceKm: destination.distanceKm.toFixed(2),
      })
      if (!courierId) continue
      await manager.insert(OrderEvent, {
        orderId: order.orderId,
        eventType: 'COURIER_ASSIGNED',
        description: 'Domiciliario asignado automáticamente',
        metadata: { courierId, source: 'AUTO' },
      })
      deferred.push({
        name: DELIVERY_EVENTS.courierAssigned,
        payload: new CourierAssignedEvent(order.orderId, courierId, 'AUTO'),
      })
    }
    return deferred
  }

  async statusChanged(manager: EntityManager, change: OrderStatusChange): Promise<DeferredEvent[]> {
    if (change.to === 'READY') {
      // Una sola vez: si el pedido vuelve a pasar por aquí, el QR ya mostrado sigue valiendo.
      await manager
        .createQueryBuilder()
        .update(Delivery)
        .set({ pickupQrToken: newQrToken() })
        .where('order_id = :orderId AND pickup_qr_token IS NULL', { orderId: change.orderId })
        .execute()
      return []
    }
    if (RELEASING_STATUSES.includes(change.to)) return this.release(manager, change)
    return []
  }

  private async release(
    manager: EntityManager,
    change: OrderStatusChange,
  ): Promise<DeferredEvent[]> {
    const delivery = await manager.findOne(Delivery, {
      where: { orderId: change.orderId },
      lock: { mode: 'pessimistic_write' },
    })
    if (!delivery?.courierId) return []
    await manager.update(
      Delivery,
      { orderId: change.orderId },
      { courierId: null, assignmentStatus: 'UNASSIGNED', assignedAt: null, acceptedAt: null },
    )
    await manager.insert(OrderEvent, {
      orderId: change.orderId,
      eventType: 'COURIER_UNASSIGNED',
      actorUserId: change.actorUserId,
      description:
        change.to === 'REJECTED'
          ? 'Domiciliario liberado: el restaurante rechazó el pedido'
          : change.reason === 'PAYMENT_EXPIRED'
            ? 'Domiciliario liberado: el pago no se aprobó a tiempo'
            : 'Domiciliario liberado: el cliente canceló el pedido',
      metadata: { courierId: delivery.courierId, reason: 'ORDER_RELEASED' },
    })
    return [
      {
        name: DELIVERY_EVENTS.courierUnassigned,
        payload: new CourierUnassignedEvent(change.orderId, delivery.courierId, 'ORDER_RELEASED'),
      },
    ]
  }
}
