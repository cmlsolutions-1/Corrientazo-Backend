import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../../common/errors/domain.exception.js'

/** Mensaje del frontend al guardar horarios inválidos (`service-schedule-panel.tsx`). */
export const INVALID_SCHEDULE_MESSAGE =
  'Cada servicio activo necesita días y una hora final posterior a la inicial.'

export const RestaurantErrors = {
  notFound: () =>
    new DomainException('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.', HttpStatus.NOT_FOUND),
  profileNotFound: () =>
    new DomainException(
      'RESTAURANT_PROFILE_NOT_FOUND',
      'Tu cuenta aún no tiene un restaurante asociado.',
      HttpStatus.NOT_FOUND,
    ),
  invalidSchedule: (details: Array<{ field: string; messages: string[] }>) =>
    new DomainException(
      'INVALID_SCHEDULE',
      INVALID_SCHEDULE_MESSAGE,
      HttpStatus.BAD_REQUEST,
      details,
    ),
}
