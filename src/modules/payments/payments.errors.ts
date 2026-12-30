import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

const conflict = (code: string, message: string) =>
  new DomainException(code, message, HttpStatus.CONFLICT)

export const PaymentsErrors = {
  checkoutNotFound: () =>
    new DomainException('CHECKOUT_NOT_FOUND', 'Compra no encontrada.', HttpStatus.NOT_FOUND),
  chargeNotFound: () =>
    new DomainException(
      'PAYMENT_NOT_FOUND',
      'Esta compra no tiene un cobro por pasarela.',
      HttpStatus.NOT_FOUND,
    ),
  refundNotFound: () =>
    new DomainException('REFUND_NOT_FOUND', 'Reembolso no encontrado.', HttpStatus.NOT_FOUND),
  alreadyCollected: () =>
    conflict('PAYMENT_ALREADY_COLLECTED', 'El recaudo de esta compra ya está aprobado.'),
  referenceTaken: () =>
    conflict(
      'PAYMENT_REFERENCE_TAKEN',
      'Esa referencia de Wompi ya está registrada en otra transacción.',
    ),
  refundNotPending: () =>
    conflict('REFUND_NOT_PENDING', 'Este reembolso ya fue registrado como ejecutado.'),
  invalidEvent: () =>
    new DomainException(
      'INVALID_EVENT',
      'El evento no tiene el formato esperado.',
      HttpStatus.BAD_REQUEST,
    ),
  invalidEventSignature: () =>
    new DomainException(
      'INVALID_EVENT_SIGNATURE',
      'La firma del evento no es válida o el evento es demasiado viejo.',
      HttpStatus.UNAUTHORIZED,
    ),
  // D-15: el restaurante no confirma ni prepara sin pago aprobado.
  orderNotPaid: () =>
    conflict(
      'ORDER_PAYMENT_PENDING',
      'El pago de este pedido todavía no está aprobado. Podrás confirmarlo cuando se apruebe.',
    ),

  // D-16: reintento del pago de una compra.
  idempotencyKeyRequired: () =>
    new DomainException(
      'IDEMPOTENCY_KEY_REQUIRED',
      'Falta el encabezado Idempotency-Key (un UUID por intento de pago).',
      HttpStatus.BAD_REQUEST,
      [{ field: 'Idempotency-Key', messages: ['Envía un UUID en el encabezado Idempotency-Key.'] }],
    ),
  idempotencyKeyReused: () =>
    conflict(
      'IDEMPOTENCY_KEY_REUSED',
      'Esa Idempotency-Key ya se usó para otra operación. Genera una nueva para este intento.',
    ),
  retryAlreadyPaid: () =>
    conflict('PAYMENT_ALREADY_APPROVED', 'El pago de esta compra ya fue aprobado.'),
  retryExpired: () =>
    conflict('PAYMENT_EXPIRED', 'El tiempo para pagar esta compra terminó. Haz una compra nueva.'),
  retryStillPending: () =>
    conflict(
      'PAYMENT_STILL_PENDING',
      'El intento de pago actual sigue pendiente. Termínalo o espera su resultado.',
    ),
  retryOrdersClosed: () =>
    conflict(
      'PAYMENT_RETRY_ORDERS_CLOSED',
      'Uno de los pedidos de esta compra ya se cerró. Haz una compra nueva con lo que necesites.',
    ),

  simulatorDisabled: () =>
    new DomainException('NOT_FOUND', 'Recurso no encontrado.', HttpStatus.NOT_FOUND),
}
