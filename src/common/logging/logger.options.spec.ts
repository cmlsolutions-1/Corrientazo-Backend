import { buildLoggerOptions } from './logger.options.js'

describe('buildLoggerOptions', () => {
  it('oculta credenciales, la clave de idempotencia y la firma de los eventos de la pasarela', () => {
    const options = buildLoggerOptions({ LOG_LEVEL: 'info', LOG_PRETTY: false }, '/v1/health')
    const http = options.pinoHttp as { redact: { paths: string[]; censor: string } }
    expect(http.redact.paths).toEqual(
      expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["idempotency-key"]',
        'req.headers["x-event-checksum"]',
      ]),
    )
    expect(http.redact.censor).toBe('[oculto]')
  })
})
