import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { createTestApp, type TestApp } from './support/test-app.js'

describe('HTTP (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication

  beforeAll(async () => {
    testApp = await createTestApp()
    app = testApp.app
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('GET /v1/health responde 200 con la base de datos arriba', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health').expect(200)
    expect(response.body).toMatchObject({ status: 'ok', info: { database: { status: 'up' } } })
  })

  it('devuelve un X-Request-Id generado, o el recibido si es seguro', async () => {
    const generated = await request(app.getHttpServer()).get('/v1/health')
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)

    const forwarded = await request(app.getHttpServer())
      .get('/v1/health')
      .set('X-Request-Id', 'req-12345678')
    expect(forwarded.headers['x-request-id']).toBe('req-12345678')

    const unsafe = await request(app.getHttpServer())
      .get('/v1/health')
      .set('X-Request-Id', 'bad id with spaces')
    expect(unsafe.headers['x-request-id']).not.toContain('bad id')
  })

  it('una ruta inexistente responde 404 con el formato de error común', async () => {
    const response = await request(app.getHttpServer()).get('/v1/no-existe').expect(404)
    expect(response.headers['x-powered-by']).toBeUndefined()
    expect(response.body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'El recurso solicitado no existe.',
    })
  })

  it('permite CORS desde el origen del frontend', async () => {
    const response = await request(app.getHttpServer())
      .options('/v1/health')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'GET')
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000')

    const other = await request(app.getHttpServer())
      .options('/v1/health')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'GET')
    expect(other.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('sirve la documentación OpenAPI en /docs', async () => {
    const response = await request(app.getHttpServer()).get('/docs-json').expect(200)
    expect(response.body.paths).toHaveProperty('/v1/health')
  })
})
