import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'
import type { PhotoProblem } from './review-rules.js'

const conflict = (code: string, message: string) =>
  new DomainException(code, message, HttpStatus.CONFLICT)

export const ReviewsErrors = {
  orderNotFound: () =>
    new DomainException('ORDER_NOT_FOUND', 'Pedido no encontrado.', HttpStatus.NOT_FOUND),
  reviewNotFound: () =>
    new DomainException('REVIEW_NOT_FOUND', 'Reseña no encontrada.', HttpStatus.NOT_FOUND),
  restaurantNotFound: () =>
    new DomainException('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.', HttpStatus.NOT_FOUND),
  productNotFound: () =>
    new DomainException('PRODUCT_NOT_FOUND', 'Producto no encontrado.', HttpStatus.NOT_FOUND),
  orderNotReviewable: () =>
    conflict('ORDER_NOT_REVIEWABLE', 'Solo puedes reseñar pedidos entregados.'),
  alreadyReviewed: () => conflict('REVIEW_ALREADY_EXISTS', 'Ya reseñaste este pedido.'),
  invalidPhotos: (problems: readonly PhotoProblem[]) =>
    new DomainException(
      'INVALID_REVIEW_PHOTO',
      'Una de las fotos no es válida o no terminó de subirse. Vuelve a adjuntarla.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      { photos: problems },
    ),
  storageUnavailable: () =>
    new DomainException(
      'STORAGE_UNAVAILABLE',
      'No pudimos procesar las fotos en este momento. Inténtalo de nuevo en unos minutos.',
      HttpStatus.SERVICE_UNAVAILABLE,
    ),
  alreadyResponded: () =>
    conflict('REVIEW_ALREADY_RESPONDED', 'Esta reseña ya tiene una respuesta del restaurante.'),
  alreadyReported: () => conflict('REVIEW_ALREADY_REPORTED', 'Esta reseña ya está reportada.'),
  notReported: () => conflict('REVIEW_NOT_REPORTED', 'Esta reseña no tiene un reporte pendiente.'),
  alreadyModerated: () =>
    conflict('REVIEW_ALREADY_MODERATED', 'Corrientazo ya revisó esta reseña.'),
  alreadyHidden: () => conflict('REVIEW_ALREADY_HIDDEN', 'La reseña ya está oculta.'),
  nothingToRestore: () =>
    conflict(
      'REVIEW_NOT_MODERATABLE',
      'La reseña está visible y no tiene reportes pendientes de revisión.',
    ),
}
