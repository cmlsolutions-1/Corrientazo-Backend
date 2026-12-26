import type { UserRole } from '../identity/entities/app-user.entity.js'
import type { OrderStatus } from './entities/customer-order.entity.js'

/**
 * Transiciones permitidas por rol: `allowedTransition` de lib/corrientazo.ts. Las del domiciliario
 * tienen además precondiciones de la Fase 6 (asignación aceptada y QR de recogida para salir;
 * QR del cliente para entregar), que valida el servicio de logística antes de pedir la transición.
 */
export const ORDER_TRANSITIONS: ReadonlyArray<{
  from: OrderStatus
  to: OrderStatus
  role: UserRole
}> = [
  { from: 'PENDING', to: 'CONFIRMED', role: 'RESTAURANT' },
  { from: 'PENDING', to: 'REJECTED', role: 'RESTAURANT' },
  { from: 'CONFIRMED', to: 'PREPARING', role: 'RESTAURANT' },
  { from: 'PREPARING', to: 'READY', role: 'RESTAURANT' },
  { from: 'READY', to: 'ON_THE_WAY', role: 'COURIER' },
  { from: 'ON_THE_WAY', to: 'DELIVERED', role: 'COURIER' },
  { from: 'ON_THE_WAY', to: 'NOT_RECEIVED', role: 'COURIER' },
  { from: 'PENDING', to: 'CANCELLED', role: 'CUSTOMER' },
]

export function canTransition(from: OrderStatus, to: OrderStatus, role: UserRole): boolean {
  return ORDER_TRANSITIONS.some(
    (rule) => rule.from === from && rule.to === to && rule.role === role,
  )
}

/**
 * Estados a los que `role` puede llevar el pedido desde `from`, para que el frontend muestre solo
 * los botones válidos. Las precondiciones del domiciliario (QR, asignación) no se evalúan aquí.
 */
export function allowedTransitions(from: OrderStatus, role: UserRole): OrderStatus[] {
  return ORDER_TRANSITIONS.filter((rule) => rule.from === from && rule.role === role).map(
    (rule) => rule.to,
  )
}

/** Estados que devuelven el inventario y liberan la entrega (D-6). */
export const RELEASING_STATUSES: readonly OrderStatus[] = ['REJECTED', 'CANCELLED']

/** `statusLabel` del frontend, para el historial y los mensajes. */
export const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING: 'Pendiente de aceptación',
  CONFIRMED: 'Confirmado',
  PREPARING: 'En preparación',
  READY: 'Listo para recoger',
  ON_THE_WAY: 'En camino',
  DELIVERED: 'Entregado',
  NOT_RECEIVED: 'No recibido por el cliente',
  REJECTED: 'Rechazado',
  CANCELLED: 'Cancelado',
}
