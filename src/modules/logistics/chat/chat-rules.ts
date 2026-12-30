import type { OrderStatus } from '../../ordering/entities/customer-order.entity.js'
import type { ChatAuthorRole } from '../entities/order-chat-message.entity.js'

/** Mensajes rápidos (respuestas de negocio, punto 11): el servidor guarda el código y el texto. */
export const QUICK_REPLIES = {
  COURIER: {
    ON_MY_WAY: 'Voy en camino',
    ARRIVED: 'Ya llegué',
    AT_GATE: 'Estoy en portería',
    CANT_FIND_ADDRESS: 'No encuentro la dirección',
    COME_OUT: 'Por favor, sal a recibir el pedido',
  },
  CUSTOMER: {
    COMING_DOWN: 'Ya bajo',
    LET_IN: 'Déjalo pasar, por favor',
    ONE_MOMENT: 'Dame un momento',
  },
} as const satisfies Record<ChatAuthorRole, Record<string, string>>

export type QuickReplyCode =
  keyof (typeof QUICK_REPLIES)['COURIER'] | keyof (typeof QUICK_REPLIES)['CUSTOMER']

export const QUICK_REPLY_CODES = [
  ...Object.keys(QUICK_REPLIES.COURIER),
  ...Object.keys(QUICK_REPLIES.CUSTOMER),
] as QuickReplyCode[]

export const CHAT_TEXT_MAX = 500

/** Texto de un mensaje rápido para ese rol, o `null` si el código es del otro rol. */
export function quickReplyText(role: ChatAuthorRole, code: string): string | null {
  const replies: Record<string, string> = QUICK_REPLIES[role]
  return Object.hasOwn(replies, code) ? replies[code] : null
}

/**
 * Ventana del chat y de la llamada: se abre al verificar la recogida (ON_THE_WAY) y se cierra al
 * entregar, al no completar la entrega o si el pedido se cierra de otra forma. Cerrado, queda en
 * solo lectura.
 */
export type ChatWindow = 'NOT_OPEN' | 'OPEN' | 'CLOSED'

export function chatWindow(status: OrderStatus, pickedUpAt: Date | null): ChatWindow {
  if (!pickedUpAt) return 'NOT_OPEN'
  return status === 'ON_THE_WAY' ? 'OPEN' : 'CLOSED'
}
