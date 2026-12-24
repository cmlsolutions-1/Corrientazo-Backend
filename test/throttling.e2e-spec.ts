import request from 'supertest'
import { createTestApp, type TestApp } from './support/test-app.js'

// Archivo propio: Vitest aísla cada archivo, así que aquí AppModule arranca con un límite bajo.
describe('Rate limiting de login y forgot (e2e)', () => {
  let testApp: TestApp
  const http = () => request(testApp.app.getHttpServer())

  beforeAll(async () => {
    testApp = await createTestApp({ AUTH_THROTTLE_LIMIT: '3', AUTH_THROTTLE_TTL: '1m' })
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('login responde 429 al superar el límite por IP', async () => {
    for (let i = 0; i < 3; i++) {
      await http()
        .post('/v1/auth/login')
        .send({ email: 'nadie@example.com', password: 'Incorrecta1' })
        .expect(401)
    }
    const blocked = await http()
      .post('/v1/auth/login')
      .send({ email: 'nadie@example.com', password: 'Incorrecta1' })
      .expect(429)
    expect(blocked.body).toEqual({
      statusCode: 429,
      code: 'TOO_MANY_REQUESTS',
      message: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
    })
  })

  it('forgot tiene su propio contador y también se limita', async () => {
    for (let i = 0; i < 3; i++) {
      await http().post('/v1/auth/password/forgot').send({ email: 'nadie@example.com' }).expect(202)
    }
    await http().post('/v1/auth/password/forgot').send({ email: 'nadie@example.com' }).expect(429)
  })

  it('las rutas sin throttling no se ven afectadas', async () => {
    await http().get('/v1/health').expect(200)
  })
})
