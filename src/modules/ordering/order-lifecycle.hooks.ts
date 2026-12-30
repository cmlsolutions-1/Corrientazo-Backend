import type { EntityManager } from 'typeorm'
import type { HousingDetails } from '../customer-account/housing.js'
import type { OrderStatus } from './entities/customer-order.entity.js'

/** Destino copiado del checkout: lo que guarda `delivery` (schema.sql §8). */
export interface OrderDestination extends HousingDetails {
  cityId: string
  addressLabel: string
  addressLine: string
  sector: string
  reference: string
  latitude: string | null
  longitude: string | null
  distanceKm: number
}

export interface CreatedOrder {
  orderId: string
  restaurantId: string
  deliveryFee: bigint
  /** Domiciliario elegido por `DispatchService` dentro de la transacción del checkout. */
  courierId: string | null
  destination: OrderDestination
}

/**
 * Evento de dominio que el módulo del gancho quiere emitir **después del commit** (si la transacción
 * falla, no se emite). Lo emite quien abrió la transacción.
 */
export interface DeferredEvent {
  name: string
  payload: object
}

/** Por qué el sistema (sin usuario) cambió el estado. */
export type SystemReason = 'PAYMENT_EXPIRED'

export interface OrderStatusChange {
  orderId: string
  from: OrderStatus
  to: OrderStatus
  /** null = el sistema (`reason` dice por qué). */
  actorUserId: string | null
  reason?: SystemReason
}

/**
 * Punto de extensión dentro de la transacción del pedido, para lo que vive en otros módulos. Se
 * ejecuta en la misma transacción (`manager`): si falla, no queda nada a medias.
 * - Fase 6 (logística, `DeliveryLifecycleHooks`): crear `delivery` y asignar el domiciliario;
 *   generar el QR de recogida en READY; liberar la entrega al rechazar o cancelar (D-6).
 * - Fase 7 (pagos, `PaymentLifecycleHooks`): `order_payment` FOOD y DELIVERY en PENDING y el cobro
 *   único de la compra; reembolso pendiente o cobro anulado al rechazar o cancelar.
 */
export abstract class OrderLifecycleHooks {
  /**
   * Antes de cambiar el estado, dentro de la transacción: lanza si el cambio no se permite por una
   * regla de otro módulo (D-15: sin pago aprobado no se confirma ni se prepara).
   */
  beforeStatusChange(_manager: EntityManager, _change: OrderStatusChange): Promise<void> {
    return Promise.resolve()
  }

  abstract ordersCreated(
    manager: EntityManager,
    orders: readonly CreatedOrder[],
  ): Promise<DeferredEvent[]>

  /** Cada transición de `OrderTransitionsService` (restaurante y cliente). */
  abstract statusChanged(
    manager: EntityManager,
    change: OrderStatusChange,
  ): Promise<DeferredEvent[]>
}
