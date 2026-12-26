import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Params } from 'nestjs-pino'
import type { Env } from '../../config/env.schema.js'

export const REQUEST_ID_HEADER = 'x-request-id'

/** Se acepta el id que mande un proxy o el cliente solo si es corto y seguro para los logs. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/

export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER]
  const id =
    typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID()
  res.setHeader(REQUEST_ID_HEADER, id)
  return id
}

/**
 * Logs JSON (pino) con un id por petición, que también se devuelve en `X-Request-Id`.
 * Las cabeceras con credenciales, la clave de idempotencia y la firma de los eventos de la pasarela
 * se ocultan; nunca se registran cuerpos de petición (tampoco el del webhook).
 */
export function buildLoggerOptions(
  env: Pick<Env, 'LOG_LEVEL' | 'LOG_PRETTY'>,
  healthPath: string,
): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: resolveRequestId,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          'req.headers["idempotency-key"]',
          'req.headers["x-event-checksum"]',
          'req.headers["x-proxy-secret"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[oculto]',
      },
      autoLogging: { ignore: (req) => req.url === healthPath },
      transport: env.LOG_PRETTY
        ? { target: 'pino-pretty', options: { singleLine: true } }
        : undefined,
    },
  }
}
