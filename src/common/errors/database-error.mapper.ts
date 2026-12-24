import { HttpStatus } from '@nestjs/common'
import { QueryFailedError } from 'typeorm'
import type { ApiErrorBody } from './api-error.js'

/** Campos de `DatabaseError` de `pg` que se usan. `detail` se ignora: contiene valores. */
interface PgErrorFields {
  code?: string
  constraint?: string
  table?: string
  column?: string
}

const PG_ERRORS: Record<string, Omit<ApiErrorBody, 'details'>> = {
  '23505': {
    statusCode: HttpStatus.CONFLICT,
    code: 'UNIQUE_VIOLATION',
    message: 'Ya existe un registro con esos datos.',
  },
  '23514': {
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    code: 'CHECK_VIOLATION',
    message: 'Los datos no cumplen las reglas del negocio.',
  },
  '23503': {
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'FOREIGN_KEY_VIOLATION',
    message: 'El registro hace referencia a otro que no existe o que todavía está en uso.',
  },
  '23502': {
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'NOT_NULL_VIOLATION',
    message: 'Falta un dato obligatorio.',
  },
}

/**
 * Traduce las violaciones de integridad de PostgreSQL a un error HTTP. Devuelve `null` para
 * cualquier otro error, que se trata como error interno.
 *
 * Solo expone el nombre de la restricción, la tabla y la columna (definidos en `schema.sql`),
 * nunca el `detail` de PostgreSQL, que incluye los valores de la fila (correos, tokens…).
 */
export function mapDatabaseError(error: unknown): ApiErrorBody | null {
  if (!(error instanceof QueryFailedError)) return null
  const fields = error.driverError as PgErrorFields
  const mapped = fields.code ? PG_ERRORS[fields.code] : undefined
  if (!mapped) return null
  const details = Object.fromEntries(
    Object.entries({
      constraint: fields.constraint,
      table: fields.table,
      column: fields.column,
    }).filter(([, value]) => value !== undefined),
  )
  return { ...mapped, details }
}
