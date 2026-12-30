import type { ActorRole } from '../ordering/events/order-events.js'
import type { SystemReason } from '../ordering/order-lifecycle.hooks.js'
import type { AssignmentSource } from '../logistics/events/delivery-events.js'
import type { OrderStatus } from '../ordering/entities/customer-order.entity.js'
import { STATUS_LABEL } from '../ordering/order-state-machine.js'

/**
 * Textos de los avisos. Donde el frontend ya tiene uno se usa el mismo (`checkout-experience.tsx`,
 * `operator-experience.tsx`, `corrientazo-app.tsx`); los demás siguen su estilo. Nunca llevan
 * montos, referencias, cuentas ni tokens QR.
 */
export const NotificationMessages = {
  orderCreated: (orderNumber: string, courierName: string | null) =>
    courierName
      ? `Nuevo pedido ${orderNumber}; domiciliario asignado: ${courierName}.`
      : `Nuevo pedido ${orderNumber}.`,

  statusChanged: (orderNumber: string, to: OrderStatus, reason?: SystemReason) => {
    if (reason === 'PAYMENT_EXPIRED') {
      return `${orderNumber}: Cancelado. El pago no se aprobó a tiempo; si aún lo quieres, haz una compra nueva.`
    }
    if (to === 'ON_THE_WAY') return `${orderNumber} fue recogido y va en camino.`
    if (to === 'DELIVERED') return `${orderNumber} fue entregado. Ya puedes reseñarlo.`
    return `${orderNumber}: ${STATUS_LABEL[to]}`
  },

  /**
   * `readyAt`: nombre del restaurante si el pedido ya está READY (reasignado después de que el
   * restaurante lo dejó listo): el domiciliario nuevo debe ir a recogerlo ya.
   */
  courierAssigned: (
    orderNumber: string,
    source: AssignmentSource,
    readyAt: string | null = null,
  ) => {
    const base =
      source === 'AUTO'
        ? `Te asignamos automáticamente el pedido ${orderNumber}.`
        : `Te asignaron el pedido ${orderNumber}`
    if (!readyAt) return base
    const sentence = base.endsWith('.') ? base : `${base}.`
    return `${sentence} Ya está listo: recógelo en ${readyAt}.`
  },

  /** Al domiciliario asignado (haya aceptado o no) cuando el restaurante deja el pedido listo. */
  readyForPickup: (orderNumber: string, restaurantName: string) =>
    `${orderNumber} está listo. Ya puedes recogerlo en ${restaurantName}.`,

  courierUnassigned: (orderNumber: string) => `Ya no tienes asignado el pedido ${orderNumber}.`,

  deliveryFailed: (orderNumber: string, reasonLabel: string) =>
    `${orderNumber}: entrega no completada (${reasonLabel}). Caso pendiente de revisión.`,

  paymentApproved: (orderNumber: string) => `${orderNumber}: pago aprobado.`,

  paymentNotApproved: (orderNumber: string) => `${orderNumber}: el pago no fue aprobado.`,

  payoutPaid: (orderNumber: string) =>
    `${orderNumber}: Corrientazo registró el pago de tu liquidación.`,

  /** D-5: al superadmin, cuando nadie más puede tomar el pedido. */
  needsCourier: (orderNumber: string) =>
    `${orderNumber}: el domiciliario rechazó la asignación y no hay otro disponible. Asígnalo manualmente.`,

  /** D-20: al superadmin, con los pedidos en curso del suspendido. */
  suspendedWithOrders: (subject: string, orderNumbers: readonly string[]) => {
    const shown = orderNumbers.slice(0, MAX_LISTED).join(', ')
    const more =
      orderNumbers.length > MAX_LISTED ? ` y ${orderNumbers.length - MAX_LISTED} más` : ''
    return `Se suspendió ${subject} con pedidos en curso: ${shown}${more}. No se cancelaron; reasígnalos o gestiónalos.`
  },

  /**
   * Chat del pedido (bloque B), al otro participante. Lleva el texto solo si es un mensaje rápido:
   * el texto libre puede tener datos personales y el aviso se ve con el teléfono bloqueado.
   */
  chatMessage: (
    orderNumber: string,
    authorRole: 'CUSTOMER' | 'COURIER',
    quickReplyText: string | null,
  ) => {
    const courier = authorRole === 'COURIER'
    if (quickReplyText) {
      return `${orderNumber}: ${courier ? 'tu domiciliario' : 'el cliente'} escribió «${quickReplyText}».`
    }
    return `${orderNumber}: tienes un mensaje nuevo ${courier ? 'de tu domiciliario' : 'del cliente'}.`
  },

  /** D-26: al restaurante, por cada reseña nueva (sin el texto: lo lee en su panel). */
  reviewReceived: (orderNumber: string, foodRating: number) =>
    `${orderNumber}: recibiste una reseña nueva (comida: ${foodRating} de 5).`,
}

/** Cuántos números de pedido se listan en un aviso de suspensión (el texto tiene un límite). */
const MAX_LISTED = 15

export type StatusRecipient = 'CUSTOMER' | 'RESTAURANT' | 'COURIER'

/**
 * A quién se avisa un cambio de estado. Nadie recibe aviso de lo que hizo él mismo:
 * - El cliente, de todo cambio que no hizo él. NOT_RECEIVED no: lo avisa `delivery.failed`, con
 *   el motivo, al cliente, al restaurante y a los superadmins.
 * - El restaurante, de una cancelación que no hizo él (hallazgo 8), salvo la del sistema. Al domiciliario se le avisa
 *   por `delivery.courier-unassigned` (D-6).
 * - El domiciliario asignado, cuando el pedido pasa a READY (con `readyForPickup`, no con el texto
 *   del cliente); si no hay domiciliario, nadie más (el admin ya tiene el aviso de D-5).
 */
export function statusChangeRecipients(to: OrderStatus, actorRole: ActorRole): StatusRecipient[] {
  if (to === 'NOT_RECEIVED') return []
  // Cancelación por pago vencido (D-12): solo el cliente; el restaurante nunca recibió el pedido
  // como nuevo (el aviso llega con el pago aprobado, D-15).
  if (actorRole === 'SYSTEM') return ['CUSTOMER']
  const recipients: StatusRecipient[] = []
  if (actorRole !== 'CUSTOMER') recipients.push('CUSTOMER')
  if (to === 'CANCELLED' && actorRole !== 'RESTAURANT') recipients.push('RESTAURANT')
  if (to === 'READY' && actorRole !== 'COURIER') recipients.push('COURIER')
  return recipients
}
