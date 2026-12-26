import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

type Details = Array<{ field: string; messages: string[] }>

export const CatalogErrors = {
  productNotFound: () =>
    new DomainException('PRODUCT_NOT_FOUND', 'Producto no encontrado.', HttpStatus.NOT_FOUND),
  promotionNotFound: () =>
    new DomainException('PROMOTION_NOT_FOUND', 'Promoción no encontrada.', HttpStatus.NOT_FOUND),
  restaurantNotFound: () =>
    new DomainException('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.', HttpStatus.NOT_FOUND),
  customOptionNotFound: () =>
    new DomainException(
      'CUSTOM_MENU_OPTION_NOT_FOUND',
      'Opción del menú no encontrada.',
      HttpStatus.NOT_FOUND,
    ),
  invalidOptionGroup: () =>
    new DomainException(
      'INVALID_OPTION_GROUP',
      'El grupo del menú no existe.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'optionGroupId', messages: ['El grupo del menú no existe.'] }],
    ),
  /** Mensajes del frontend (`ProductPromotionEditor` y `PromotionEditor`). */
  invalidLinkedPromotion: (details: Details) =>
    new DomainException(
      'INVALID_PROMOTION',
      'Revisa el nombre, las fechas y que el precio promocional sea menor al habitual.',
      HttpStatus.BAD_REQUEST,
      details,
    ),
  invalidStandalonePromotion: (details: Details) =>
    new DomainException(
      'INVALID_PROMOTION',
      'Revisa el nombre, la vigencia y que el precio promocional sea menor al original.',
      HttpStatus.BAD_REQUEST,
      details,
    ),
  productNotPromotable: () =>
    new DomainException(
      'PRODUCT_NOT_PROMOTABLE',
      'Solo se pueden promocionar productos visibles y no agotados.',
      HttpStatus.CONFLICT,
    ),
  promotionAlreadyExists: () =>
    new DomainException(
      'PROMOTION_ALREADY_EXISTS',
      'Este producto ya tiene una promoción. Edítala en lugar de crear otra.',
      HttpStatus.CONFLICT,
    ),
}
