/** Eventos de dominio de restaurantes (se emiten después del commit). */
export const RESTAURANT_EVENTS = {
  suspended: 'restaurant.suspended',
} as const

/**
 * El admin suspendió un restaurante activo (D-20). No recibe pedidos nuevos y los que tiene en
 * curso siguen como están: se avisa a los superadmins con la lista.
 */
export class RestaurantSuspendedEvent {
  constructor(
    readonly restaurantId: string,
    readonly actorUserId: string | null,
  ) {}
}
