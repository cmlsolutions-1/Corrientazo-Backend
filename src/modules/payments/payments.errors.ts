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
  simulatorDisabled: () =>
    new DomainException('NOT_FOUND', 'Recurso no encontrado.', HttpStatus.NOT_FOUND),
}
