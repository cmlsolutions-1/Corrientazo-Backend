/** Eventos de dominio de logística (se emiten después del commit). Los escucha NotificationsListener. */
export const DELIVERY_EVENTS = {
  courierAssigned: 'delivery.courier-assigned',
  courierUnassigned: 'delivery.courier-unassigned',
  failed: 'delivery.failed',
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

/** Se le retiró un pedido: el admin lo reasignó o retiró, o el pedido se rechazó o canceló (D-6). */
export class CourierUnassignedEvent {
  constructor(
    readonly orderId: string,
    readonly courierId: string,
    readonly reason: 'ORDER_RELEASED' | 'ADMIN',
  ) {}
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
