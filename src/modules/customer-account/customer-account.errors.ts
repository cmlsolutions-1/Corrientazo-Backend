import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

type Details = Array<{ field: string; messages: string[] }>

export const CustomerAccountErrors = {
  addressNotFound: () =>
    new DomainException('ADDRESS_NOT_FOUND', 'Dirección no encontrada.', HttpStatus.NOT_FOUND),
  invalidCity: () =>
    new DomainException(
      'INVALID_CITY',
      'Elige una ciudad donde opere Corrientazo.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'cityId', messages: ['Elige una ciudad donde opere Corrientazo.'] }],
    ),
  defaultAddressRequired: () =>
    new DomainException(
      'DEFAULT_ADDRESS_REQUIRED',
      'Debes tener una dirección principal: marca otra como principal.',
      HttpStatus.CONFLICT,
    ),
  cartItemNotFound: () =>
    new DomainException(
      'CART_ITEM_NOT_FOUND',
      'El producto no está en tu carrito.',
      HttpStatus.NOT_FOUND,
    ),
  productNotFound: () =>
    new DomainException('PRODUCT_NOT_FOUND', 'Producto no encontrado.', HttpStatus.NOT_FOUND),
  promotionNotFound: () =>
    new DomainException('PROMOTION_NOT_FOUND', 'Promoción no encontrada.', HttpStatus.NOT_FOUND),
  restaurantNotFound: () =>
    new DomainException('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.', HttpStatus.NOT_FOUND),
  restaurantClosed: (name: string) =>
    new DomainException(
      'RESTAURANT_CLOSED',
      `${name} está cerrado y no recibe pedidos en este momento.`,
      HttpStatus.CONFLICT,
    ),
  soldOut: () =>
    new DomainException('PRODUCT_SOLD_OUT', 'Este producto está agotado.', HttpStatus.CONFLICT),
  insufficientStock: (stock: number) =>
    new DomainException(
      'INSUFFICIENT_STOCK',
      `Solo hay ${stock} unidades disponibles.`,
      HttpStatus.CONFLICT,
    ),
  productNotAvailable: (message: string) =>
    new DomainException(
      'PRODUCT_NOT_AVAILABLE',
      `Este producto no se puede pedir ahora ni programar. ${message}`,
      HttpStatus.CONFLICT,
    ),
  promotionNotAvailable: () =>
    new DomainException(
      'PROMOTION_NOT_AVAILABLE',
      'Esta promoción no está vigente.',
      HttpStatus.CONFLICT,
    ),
  linkedPromotion: () =>
    new DomainException(
      'LINKED_PROMOTION',
      'Esta promoción es de un producto: agrega el producto (type PRODUCT) y se aplica sola.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'promotionId', messages: ['Agrega el producto de la promoción.'] }],
    ),
  invalidCustomMeal: (details: Details) =>
    new DomainException(
      'INVALID_CUSTOM_MEAL',
      'Revisa las opciones de tu comida al gusto.',
      HttpStatus.BAD_REQUEST,
      details,
    ),
  validation: (details: Details) =>
    new DomainException(
      'VALIDATION_ERROR',
      'Los datos enviados no son válidos.',
      HttpStatus.BAD_REQUEST,
      details,
    ),
}
