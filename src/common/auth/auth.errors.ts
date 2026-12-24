import { HttpStatus } from '@nestjs/common'
import { DomainException } from '../errors/domain.exception.js'

/** Errores de autenticación y autorización compartidos por los guards y los servicios. */
export const AuthErrors = {
  unauthenticated: () =>
    new DomainException('UNAUTHENTICATED', 'Debes iniciar sesión.', HttpStatus.UNAUTHORIZED),
  forbidden: () =>
    new DomainException(
      'FORBIDDEN',
      'No tienes permiso para realizar esta acción.',
      HttpStatus.FORBIDDEN,
    ),
  // Mensaje del Login del frontend (RN-02).
  accountInactive: () =>
    new DomainException(
      'ACCOUNT_INACTIVE',
      'Esta cuenta está inactiva. Contacta a soporte.',
      HttpStatus.FORBIDDEN,
    ),
}
