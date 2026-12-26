import type { OpenAPIObject } from '@nestjs/swagger'
import { ERROR_SCHEMA_REF, withErrorSchema } from './openapi-errors.js'

describe('withErrorSchema', () => {
  it('agrega el error común a las respuestas 4xx/5xx sin contenido y respeta las demás', () => {
    const custom = { 'application/json': { schema: { type: 'string' } } }
    const document = {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/x': {
          get: {
            responses: {
              200: { description: 'ok' },
              404: { description: 'NOT_FOUND' },
              503: { description: 'caída' },
              429: { description: 'límite', content: custom },
            },
          },
          parameters: [],
        },
      },
    } as unknown as OpenAPIObject
    const responses = withErrorSchema(document).paths['/x'].get!.responses as Record<
      string,
      { content?: unknown }
    >
    expect(responses[200].content).toBeUndefined()
    expect(responses[404].content).toEqual({
      'application/json': { schema: { $ref: ERROR_SCHEMA_REF } },
    })
    expect(responses[503].content).toBeDefined()
    expect(responses[429].content).toBe(custom)
  })
})
