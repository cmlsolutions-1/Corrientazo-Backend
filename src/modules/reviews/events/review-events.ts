/** Eventos de dominio de reseñas (se emiten después del commit). */
export const REVIEW_EVENTS = {
  created: 'review.created',
} as const

/** El cliente reseñó un pedido entregado: aviso al restaurante (D-26). */
export class ReviewCreatedEvent {
  constructor(
    readonly reviewId: string,
    readonly orderId: string,
    readonly restaurantId: string,
    readonly foodRating: number,
  ) {}
}
