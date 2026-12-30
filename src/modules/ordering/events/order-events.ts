import type { UserRole } from '../../identity/entities/app-user.entity.js'
import type { OrderStatus } from '../entities/customer-order.entity.js'
import type { SystemReason } from '../order-lifecycle.hooks.js'

/** Quién hizo el cambio: un rol o el sistema (expiración del pago, D-12). */
export type ActorRole = UserRole | 'SYSTEM'

/** Nombres de los eventos de dominio de pedidos (se emiten después del commit). */
export const ORDER_EVENTS = {
  created: 'order.created',
  statusChanged: 'order.status-changed',
} as const

/** Un pedido nuevo de un checkout. Lo escuchan notificaciones y logística. */
export class OrderCreatedEvent {
  constructor(
    readonly orderId: string,
    readonly orderNumber: string,
    readonly checkoutId: string,
    readonly customerId: string,
    readonly restaurantId: string,
  ) {}
}

/**
 * Un cambio de estado. Con REJECTED o CANCELLED, la Fase 6 notifica al domiciliario que tenía
 * asignado (D-6); la liberación de la entrega ya ocurrió dentro de la transacción.
 */
export class OrderStatusChangedEvent {
  constructor(
    readonly orderId: string,
    readonly orderNumber: string,
    readonly customerId: string,
    readonly restaurantId: string,
    readonly from: OrderStatus,
    readonly to: OrderStatus,
    readonly actorUserId: string | null,
    readonly actorRole: ActorRole,
    readonly reason?: SystemReason,
  ) {}
}
