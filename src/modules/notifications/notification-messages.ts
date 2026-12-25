import type { UserRole } from '../identity/entities/app-user.entity.js'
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

  statusChanged: (orderNumber: string, to: OrderStatus) => {
    if (to === 'ON_THE_WAY') return `${orderNumber} fue recogido y va en camino.`
    if (to === 'DELIVERED') return `${orderNumber} fue entregado. Ya puedes reseñarlo.`
    return `${orderNumber}: ${STATUS_LABEL[to]}`
  },

  courierAssigned: (orderNumber: string, source: AssignmentSource) =>
    source === 'AUTO'
      ? `Te asignamos automáticamente el pedido ${orderNumber}.`
      : `Te asignaron el pedido ${orderNumber}`,

  courierUnassigned: (orderNumber: string) => `Ya no tienes asignado el pedido ${orderNumber}.`,

  deliveryFailed: (orderNumber: string, reasonLabel: string) =>
    `${orderNumber}: entrega no completada (${reasonLabel}). Caso pendiente de revisión.`,

  paymentApproved: (orderNumber: string) => `${orderNumber}: pago aprobado.`,

  paymentNotApproved: (orderNumber: string) => `${orderNumber}: el pago no fue aprobado.`,

  payoutPaid: (orderNumber: string) =>
    `${orderNumber}: Corrientazo registró el pago de tu liquidación.`,
}

export type StatusRecipient = 'CUSTOMER' | 'RESTAURANT'

/**
 * A quién se avisa un cambio de estado. Nadie recibe aviso de lo que hizo él mismo:
 * - El cliente, de todo cambio que no hizo él. NOT_RECEIVED no: lo avisa `delivery.failed`, con
 *   el motivo, al cliente, al restaurante y a los superadmins.
 * - El restaurante, de una cancelación que no hizo él (hallazgo 8). Al domiciliario se le avisa
 *   por `delivery.courier-unassigned` (D-6).
 */
export function statusChangeRecipients(to: OrderStatus, actorRole: UserRole): StatusRecipient[] {
  if (to === 'NOT_RECEIVED') return []
  const recipients: StatusRecipient[] = []
  if (actorRole !== 'CUSTOMER') recipients.push('CUSTOMER')
  if (to === 'CANCELLED' && actorRole !== 'RESTAURANT') recipients.push('RESTAURANT')
  return recipients
}
