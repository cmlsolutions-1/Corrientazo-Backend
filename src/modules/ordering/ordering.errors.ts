import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'
import type { Blocker } from '../customer-account/cart/quote-rules.js'

export const OrderingErrors = {
  idempotencyKeyRequired: () =>
    new DomainException(
      'IDEMPOTENCY_KEY_REQUIRED',
      'Falta el encabezado Idempotency-Key (un UUID por intento de compra).',
      HttpStatus.BAD_REQUEST,
      [{ field: 'Idempotency-Key', messages: ['Envía un UUID en el encabezado Idempotency-Key.'] }],
    ),
  idempotencyKeyReused: () =>
    new DomainException(
      'IDEMPOTENCY_KEY_REUSED',
      'Esa Idempotency-Key ya se usó para otra compra. Genera una nueva para este intento.',
      HttpStatus.CONFLICT,
    ),
  paymentMethodUnavailable: () =>
    new DomainException(
      'PAYMENT_METHOD_UNAVAILABLE',
      'Ese medio de pago no está disponible.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [{ field: 'paymentMethodCode', messages: ['Ese medio de pago no está disponible.'] }],
    ),
  checkoutBlocked: (blockers: readonly Blocker[]) =>
    new DomainException('CHECKOUT_BLOCKED', blockers[0].message, HttpStatus.UNPROCESSABLE_ENTITY, {
      blockers,
    }),
  pricesChanged: () =>
    new DomainException(
      'PRICES_CHANGED',
      'Uno o más precios cambiaron. Actualizamos el total; revísalo y confirma de nuevo.',
      HttpStatus.CONFLICT,
    ),
  insufficientStock: () =>
    new DomainException(
      'INSUFFICIENT_STOCK',
      'No hay inventario suficiente para uno o más productos.',
      HttpStatus.CONFLICT,
    ),
  checkoutNotFound: () =>
    new DomainException('CHECKOUT_NOT_FOUND', 'Compra no encontrada.', HttpStatus.NOT_FOUND),
  phoneRequired: () =>
    new DomainException(
      'PHONE_REQUIRED',
      'Agrega tu número de celular en tu perfil antes de comprar: el domiciliario lo usa para contactarte durante la entrega.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [{ field: 'phone', messages: ['Agrega tu número de celular en tu perfil.'] }],
    ),
  orderNotFound: () =>
    new DomainException('ORDER_NOT_FOUND', 'Pedido no encontrado.', HttpStatus.NOT_FOUND),
  invalidTransition: (message: string) =>
    new DomainException('ORDER_INVALID_TRANSITION', message, HttpStatus.CONFLICT),
  concurrentUpdate: () =>
    new DomainException(
      'ORDER_CONCURRENT_UPDATE',
      'El pedido cambió mientras lo actualizabas. Recarga e inténtalo de nuevo.',
      HttpStatus.CONFLICT,
    ),
}
