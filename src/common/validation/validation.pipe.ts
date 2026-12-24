import { HttpStatus, ValidationPipe, type ValidationError } from '@nestjs/common'
import { DomainException } from '../errors/domain.exception.js'

export interface FieldError {
  field: string
  messages: string[]
}

/** Mensajes de class-validator que no vienen de un DTO (p. ej. `forbidNonWhitelisted`). */
const BUILT_IN_MESSAGES: Record<string, (field: string) => string> = {
  whitelistValidation: (field) => `El campo ${field} no está permitido.`,
}

/** Aplana los errores (incluidos los anidados) a `{ field, messages }` con rutas `a.b.c`. */
export function flattenValidationErrors(errors: ValidationError[], parent = ''): FieldError[] {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property
    const own = Object.entries(error.constraints ?? {}).map(([constraint, message]) =>
      BUILT_IN_MESSAGES[constraint] ? BUILT_IN_MESSAGES[constraint](field) : message,
    )
    const nested = flattenValidationErrors(error.children ?? [], field)
    return own.length ? [{ field, messages: own }, ...nested] : nested
  })
}

/**
 * `ValidationPipe` global: quita y rechaza propiedades no declaradas y transforma los tipos.
 * Los DTOs declaran sus mensajes en español; la respuesta es `VALIDATION_ERROR` con el detalle
 * por campo.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new DomainException(
        'VALIDATION_ERROR',
        'Los datos enviados no son válidos.',
        HttpStatus.BAD_REQUEST,
        flattenValidationErrors(errors),
      ),
  })
}
