import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

const conflict = (code: string, message: string) =>
  new DomainException(code, message, HttpStatus.CONFLICT)

export const LogisticsErrors = {
  courierNotFound: () =>
    new DomainException('COURIER_NOT_FOUND', 'Domiciliario no encontrado.', HttpStatus.NOT_FOUND),
  companyNotFound: () =>
    new DomainException(
      'COURIER_COMPANY_NOT_FOUND',
      'Empresa de domiciliarios no encontrada.',
      HttpStatus.NOT_FOUND,
    ),
  companyNameTaken: () =>
    conflict(
      'COURIER_COMPANY_NAME_TAKEN',
      'Ya existe una empresa de domiciliarios con ese nombre.',
    ),
  companyTaxIdTaken: () =>
    conflict('COURIER_COMPANY_TAX_ID_TAKEN', 'Ya existe una empresa de domiciliarios con ese NIT.'),
  cityNotFound: () =>
    new DomainException(
      'CITY_NOT_FOUND',
      'Ciudad no encontrada.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [{ field: 'cityId', messages: ['Ciudad no encontrada.'] }],
    ),
  deliveryNotFound: () =>
    new DomainException('DELIVERY_NOT_FOUND', 'Entrega no encontrada.', HttpStatus.NOT_FOUND),
  deliveryMissing: () =>
    conflict(
      'DELIVERY_MISSING',
      'Este pedido no tiene datos de entrega (se creó antes de la logística).',
    ),

  // Domiciliario: flujo de la entrega
  assignmentNotPending: () =>
    conflict('ASSIGNMENT_NOT_PENDING', 'Esta asignación ya fue aceptada.'),
  rejectNotAllowed: () =>
    conflict(
      'ASSIGNMENT_REJECT_NOT_ALLOWED',
      'Ya aceptaste este pedido: si no puedes hacerlo, reporta una novedad.',
    ),
  assignmentNotAccepted: () =>
    conflict('ASSIGNMENT_NOT_ACCEPTED', 'Primero acepta la asignación de este pedido.'),
  deliveryClosed: () => conflict('DELIVERY_CLOSED', 'Este pedido ya no está activo.'),
  notReadyForPickup: () =>
    conflict(
      'ORDER_NOT_READY_FOR_PICKUP',
      'Este pedido todavía no está listo para recoger o no está asignado a ti.',
    ),
  pickupAlreadyVerified: () =>
    conflict('PICKUP_ALREADY_VERIFIED', 'La recogida de este pedido ya fue verificada.'),
  notPickedUp: () =>
    conflict('ORDER_NOT_ON_THE_WAY', 'Primero debes verificar la recogida de este pedido.'),
  deliveryAlreadyVerified: () =>
    conflict('DELIVERY_ALREADY_VERIFIED', 'La entrega de este pedido ya fue verificada.'),
  failNotAllowed: () =>
    conflict(
      'DELIVERY_FAIL_NOT_ALLOWED',
      'Solo puedes reportar esta novedad cuando el pedido está en camino.',
    ),
  invalidQr: (stage: 'pickup' | 'delivery') =>
    new DomainException(
      'INVALID_QR',
      stage === 'pickup'
        ? 'Este QR no es válido o no pertenece a este pedido.'
        : 'Este QR no es válido o no pertenece a este cliente y pedido.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),

  // Disponibilidad y novedades
  openIncident: () =>
    conflict(
      'COURIER_INCIDENT_OPEN',
      'Tienes una novedad activa. Resuélvela antes de volver a conectarte.',
    ),
  incidentAlreadyOpen: () =>
    conflict('COURIER_INCIDENT_ALREADY_OPEN', 'Ya tienes una novedad abierta. Resuélvela primero.'),
  incidentNotFound: () =>
    new DomainException(
      'COURIER_INCIDENT_NOT_FOUND',
      'Novedad no encontrada.',
      HttpStatus.NOT_FOUND,
    ),
  incidentAlreadyResolved: () =>
    conflict('COURIER_INCIDENT_RESOLVED', 'Esta novedad ya fue resuelta.'),

  // Ubicación
  locationNotAllowed: () =>
    conflict(
      'LOCATION_NOT_ALLOWED',
      'Solo puedes compartir tu ubicación mientras llevas un pedido en camino.',
    ),
  locationStale: () =>
    new DomainException(
      'LOCATION_STALE',
      'La posición es demasiado antigua o tiene una hora futura.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [{ field: 'at', messages: ['Envía una posición de los últimos 15 minutos.'] }],
    ),
  locationUnavailable: () =>
    new DomainException(
      'COURIER_LOCATION_UNAVAILABLE',
      'La ubicación del domiciliario no está disponible en este momento.',
      HttpStatus.NOT_FOUND,
    ),

  // Admin: asignación (D-8)
  assignmentLocked: () =>
    conflict(
      'ASSIGNMENT_LOCKED',
      'No se puede cambiar el domiciliario de un pedido en camino o terminado.',
    ),
  courierUnavailable: () =>
    conflict('COURIER_UNAVAILABLE', 'El domiciliario no está disponible (fuera de línea).'),
  courierHasIncident: () =>
    conflict('COURIER_HAS_INCIDENT', 'El domiciliario tiene una novedad abierta.'),
  courierOtherCity: () =>
    conflict('COURIER_OTHER_CITY', 'El domiciliario es de otra ciudad que el pedido.'),
  commissionBelowDiscount: () =>
    conflict(
      'COMMISSION_BELOW_DISCOUNT',
      'La comisión de ese domiciliario no cubre el descuento de domicilio que ya tiene el pedido.',
    ),
  failureNotFound: () =>
    new DomainException(
      'DELIVERY_FAILURE_NOT_FOUND',
      'No hay una entrega no completada para ese pedido.',
      HttpStatus.NOT_FOUND,
    ),
  failureAlreadyResolved: () => conflict('DELIVERY_FAILURE_RESOLVED', 'Este caso ya fue resuelto.'),
  chatNotOpen: () =>
    conflict(
      'CHAT_NOT_OPEN',
      'El chat y la llamada se habilitan cuando el domiciliario recoge el pedido.',
    ),
  chatClosed: () =>
    conflict('CHAT_CLOSED', 'El pedido terminó: la conversación quedó en solo lectura.'),
  chatAdminNotAllowed: () =>
    new DomainException(
      'CHAT_NOT_AVAILABLE',
      'Solo se puede consultar el chat de un pedido con una novedad o una entrega no completada.',
      HttpStatus.FORBIDDEN,
    ),
  quickReplyNotAllowed: () =>
    new DomainException(
      'QUICK_REPLY_NOT_ALLOWED',
      'Ese mensaje rápido no está disponible para tu rol.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      [{ field: 'quickReply', messages: ['Ese mensaje rápido no está disponible para tu rol.'] }],
    ),
  chatMessageRequired: () =>
    new DomainException(
      'VALIDATION_ERROR',
      'Los datos enviados no son válidos.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'text', messages: ['Escribe un mensaje o elige un mensaje rápido (solo uno).'] }],
    ),
}
