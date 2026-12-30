/** Eventos de dominio de logística (se emiten después del commit). Los escucha NotificationsListener. */
export const DELIVERY_EVENTS = {
  courierAssigned: 'delivery.courier-assigned',
  courierUnassigned: 'delivery.courier-unassigned',
  failed: 'delivery.failed',
  needsCourier: 'delivery.needs-courier',
  chatMessage: 'delivery.chat-message',
} as const

export type AssignmentSource = 'AUTO' | 'ADMIN'

/** Se le asignó un pedido a un domiciliario (aviso al domiciliario). */
export class CourierAssignedEvent {
  constructor(
    readonly orderId: string,
    readonly courierId: string,
    readonly source: AssignmentSource,
  ) {}
}

/**
 * Se le retiró un pedido: el admin lo reasignó o retiró, el pedido se rechazó o canceló (D-6), o
 * el propio domiciliario rechazó la asignación (D-5; a él no se le avisa).
 */
export class CourierUnassignedEvent {
  constructor(
    readonly orderId: string,
    readonly courierId: string,
    readonly reason: 'ORDER_RELEASED' | 'ADMIN' | 'REJECTED',
  ) {}
}

/**
 * D-5: un domiciliario rechazó la asignación y no quedó otro candidato: el pedido queda sin
 * domiciliario hasta que el admin lo asigne (aviso a los superadmins).
 */
export class DeliveryNeedsCourierEvent {
  constructor(readonly orderId: string) {}
}

/** Entrega no completada (NO_RECIBIDO): aviso al cliente, al restaurante y a superadmins. */
export class DeliveryFailedEvent {
  constructor(
    readonly orderId: string,
    readonly courierId: string,
    readonly customerId: string,
    readonly restaurantId: string,
    readonly reason: string,
  ) {}
}

/** Mensaje nuevo en el chat del pedido (aviso al otro participante). */
export class ChatMessageSentEvent {
  constructor(
    readonly orderId: string,
    readonly messageId: string,
    readonly recipientUserId: string,
    readonly authorRole: 'CUSTOMER' | 'COURIER',
    /** Texto del mensaje rápido; null si es texto libre (no va en el aviso). */
    readonly quickReplyText: string | null,
  ) {}
}
