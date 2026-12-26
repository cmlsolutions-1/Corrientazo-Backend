import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import type { ApiErrorBody } from './api-error.js'

/** Esquema OpenAPI del error común (`ApiErrorBody`). Se agrega a toda respuesta 4xx y 5xx. */
export class ApiErrorResponseDto implements ApiErrorBody {
  @ApiProperty({ example: 404 }) statusCode: number
  @ApiProperty({ example: 'ORDER_NOT_FOUND', description: 'Estable: el frontend decide con él' })
  code: string
  @ApiProperty({ example: 'Pedido no encontrado.', description: 'En español, se puede mostrar' })
  message: string
  @ApiPropertyOptional({
    description:
      'Según el código: lista de `{ field, messages }` en VALIDATION_ERROR, `{ retryAfterSeconds }` ' +
      'en TOO_MANY_REQUESTS, `{ blockers }` en CHECKOUT_BLOCKED, etc.',
    oneOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
  })
  details?: unknown
}
