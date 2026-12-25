import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

const conflict = (code: string, message: string, details?: unknown) =>
  new DomainException(code, message, HttpStatus.CONFLICT, details)

const notFound = (code: string, message: string) =>
  new DomainException(code, message, HttpStatus.NOT_FOUND)

export const FinanceErrors = {
  orderNotFound: () => notFound('ORDER_NOT_FOUND', 'Pedido no encontrado.'),
  restaurantNotFound: () => notFound('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.'),
  courierNotFound: () => notFound('COURIER_NOT_FOUND', 'Domiciliario no encontrado.'),
  cityNotFound: () =>
    new DomainException('CITY_NOT_FOUND', 'Ciudad no encontrada.', HttpStatus.UNPROCESSABLE_ENTITY),
  payoutAccountNotFound: () =>
    notFound('PAYOUT_ACCOUNT_NOT_FOUND', 'El proveedor no tiene una cuenta vinculada.'),
  feeTierNotFound: () => notFound('FEE_TIER_NOT_FOUND', 'Tramo de tarifa no encontrado.'),
  feeTierDuplicate: () =>
    conflict('FEE_TIER_DUPLICATE', 'Ya existe un tramo con ese límite de kilómetros.'),
  lastFeeTier: () =>
    conflict(
      'LAST_FEE_TIER',
      'La tabla general necesita al menos un tramo de distancia y tarifa de domicilio.',
    ),
  commissionRuleDuplicate: () =>
    conflict('COMMISSION_RULE_DUPLICATE', 'Ya hay una regla de comisiones con esa vigencia.'),
  promotionNotFound: () =>
    notFound('PLATFORM_PROMOTION_NOT_FOUND', 'Promoción de Corrientazo no encontrada.'),
  invalidPromotionDates: () =>
    new DomainException(
      'VALIDATION_ERROR',
      'Completa el nombre, un porcentaje entre 1 y 100, y un rango de fechas válido.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'endsOn', messages: ['La fecha final no puede ser anterior a la inicial.'] }],
    ),
  deliveryNotReviewable: () =>
    conflict(
      'DELIVERY_NOT_REVIEWABLE',
      'Solo se corroboran pedidos entregados con la recogida y la entrega verificadas con QR.',
    ),
  deliveryAlreadyReviewed: () =>
    conflict('DELIVERY_ALREADY_REVIEWED', 'La entrega de este pedido ya fue corroborada.'),
  payoutNotReady: (code: string, message: string) =>
    conflict('PAYOUT_NOT_READY', message, { reason: code }),
  payoutAlreadyAuthorized: () =>
    conflict('PAYOUT_ALREADY_AUTHORIZED', 'El pago ya fue autorizado.'),
  payoutNotAuthorized: () =>
    conflict('PAYOUT_NOT_AUTHORIZED', 'Primero autoriza el pago del proveedor.'),
  payoutAlreadyPaid: () =>
    conflict('PAYOUT_ALREADY_PAID', 'Este proveedor ya tiene un pago registrado para el pedido.'),
  payoutReferenceTaken: () =>
    conflict(
      'PAYOUT_REFERENCE_TAKEN',
      'Ingresa una referencia de pago Wompi válida y no utilizada.',
    ),
}
