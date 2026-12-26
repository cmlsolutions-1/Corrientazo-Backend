import type { OpenAPIObject } from '@nestjs/swagger'
import { ApiErrorResponseDto } from './api-error.dto.js'

export const ERROR_SCHEMA_REF = `#/components/schemas/${ApiErrorResponseDto.name}`

/**
 * Toda respuesta 4xx/5xx documentada sale con el error común `{ statusCode, code, message,
 * details }` (AllExceptionsFilter). Así cada `@ApiXxxResponse({ description })` no tiene que
 * repetir el tipo. Requiere `ApiErrorResponseDto` en `extraModels`.
 */
export function withErrorSchema(document: OpenAPIObject): OpenAPIObject {
  for (const pathItem of Object.values(document.paths)) {
    for (const operation of Object.values(pathItem)) {
      const responses = (operation as { responses?: Record<string, { content?: unknown }> })
        ?.responses
      if (!responses || typeof responses !== 'object') continue
      for (const [status, response] of Object.entries(responses)) {
        if (Number(status) >= 400 && !response.content) {
          response.content = { 'application/json': { schema: { $ref: ERROR_SCHEMA_REF } } }
        }
      }
    }
  }
  return document
}
