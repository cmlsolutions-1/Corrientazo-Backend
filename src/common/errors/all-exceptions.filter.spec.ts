import {
  type ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { QueryFailedError } from 'typeorm'
import { AllExceptionsFilter } from './all-exceptions.filter.js'

const pgError = (fields: Record<string, string>) =>
  new QueryFailedError('INSERT ...', [], Object.assign(new Error('pg error'), fields))

function createHost() {
  const json = vi.fn()
  const status = vi.fn(() => ({ json }))
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost
  return { host, status, json }
}

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter()

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  describe('errores de PostgreSQL', () => {
    it.each([
      ['23505', 409, 'UNIQUE_VIOLATION'],
      ['23514', 422, 'CHECK_VIOLATION'],
      ['23503', 400, 'FOREIGN_KEY_VIOLATION'],
      ['23502', 400, 'NOT_NULL_VIOLATION'],
    ])('traduce %s a %i (%s)', (code, statusCode, apiCode) => {
      const body = filter.toBody(
        pgError({ code, constraint: 'uq_app_user_email', table: 'app_user' }),
      )
      expect(body).toMatchObject({
        statusCode,
        code: apiCode,
        details: { constraint: 'uq_app_user_email', table: 'app_user' },
      })
      expect(body.message).toEqual(expect.any(String))
    })

    it('incluye la columna en un NOT NULL y omite los campos ausentes', () => {
      const body = filter.toBody(pgError({ code: '23502', column: 'full_name', table: 'app_user' }))
      expect(body.details).toEqual({ column: 'full_name', table: 'app_user' })
    })

    it('nunca expone el detail de PostgreSQL, que contiene valores', () => {
      const body = filter.toBody(
        pgError({
          code: '23505',
          constraint: 'uq_app_user_email',
          detail: 'Key (email)=(cliente@corrientazo.demo) already exists.',
        }),
      )
      expect(JSON.stringify(body)).not.toContain('cliente@corrientazo.demo')
    })

    it('responde 500 genérico para otros códigos de PostgreSQL', () => {
      const body = filter.toBody(pgError({ code: '42P01' }))
      expect(body).toEqual({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: expect.any(String),
      })
    })
  })

  describe('HttpException', () => {
    it('reemplaza los mensajes en inglés de Nest por uno en español', () => {
      expect(filter.toBody(new NotFoundException())).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'El recurso solicitado no existe.',
      })
      expect(filter.toBody(new NotFoundException('Cannot GET /v1/nada')).message).toBe(
        'El recurso solicitado no existe.',
      )
    })

    it('conserva un mensaje propio de la app', () => {
      expect(filter.toBody(new ConflictException('El correo ya está registrado'))).toEqual({
        statusCode: 409,
        code: 'CONFLICT',
        message: 'El correo ya está registrado',
      })
    })

    it('usa code, message y details cuando la app los define', () => {
      const exception = new HttpException(
        {
          code: 'ORDER_NOT_PENDING',
          message: 'El pedido ya no está pendiente',
          details: { id: 1 },
        },
        409,
      )
      expect(filter.toBody(exception)).toEqual({
        statusCode: 409,
        code: 'ORDER_NOT_PENDING',
        message: 'El pedido ya no está pendiente',
        details: { id: 1 },
      })
    })

    it('agrupa los errores del ValidationPipe en VALIDATION_ERROR', () => {
      const exception = new BadRequestException(['email must be an email'])
      expect(filter.toBody(exception)).toEqual({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no son válidos.',
        details: ['email must be an email'],
      })
    })

    it('conserva los detalles de un 503 (p. ej. el health check)', () => {
      const exception = new ServiceUnavailableException({
        status: 'error',
        details: { database: { status: 'down' } },
      })
      expect(filter.toBody(exception)).toMatchObject({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        details: { database: { status: 'down' } },
      })
    })
  })

  it('oculta los errores inesperados detrás de un 500 y los registra', () => {
    const body = filter.toBody(new Error('secreto interno'))
    expect(body).toEqual({ statusCode: 500, code: 'INTERNAL_ERROR', message: expect.any(String) })
    expect(JSON.stringify(body)).not.toContain('secreto interno')
    expect(Logger.prototype.error).toHaveBeenCalled()
  })

  it('escribe el cuerpo con el estado correspondiente en la respuesta', () => {
    const { host, status, json } = createHost()
    filter.catch(pgError({ code: '23505', constraint: 'uq_restaurant_slug' }), host)
    expect(status).toHaveBeenCalledWith(409)
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNIQUE_VIOLATION' }))
  })
})
