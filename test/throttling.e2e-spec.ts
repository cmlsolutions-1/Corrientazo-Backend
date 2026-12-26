import request from 'supertest'
import { createTestApp, type TestApp } from './support/test-app.js'

const PROXY_SECRET = 'proxy-secret-de-prueba-0123456789abcdef'
const PASSWORD = 'Clave-Segura-123'

/**
 * Archivo propio: Vitest aísla cada archivo, así que aquí AppModule arranca con límites bajos.
 * - auth-ip: 10 por minuto por IP real (holgado en producción: 100).
 * - fallos de login por correo + IP: 3.
 * - recuperación por correo + IP: 2.
 * Las peticiones de supertest salen de 127.0.0.1; el "intermediario de Next" se simula con
 * `X-Proxy-Secret` + `X-Forwarded-For`.
 */
describe('Rate limiting de login y forgot (e2e)', () => {
  let testApp: TestApp
  const http = () => request(testApp.app.getHttpServer())
  const viaProxy = (path: string, clientIp: string) =>
    http().post(path).set('X-Proxy-Secret', PROXY_SECRET).set('X-Forwarded-For', clientIp)
  const users = Array.from({ length: 20 }, (_, i) => `throttle-${i}@example.com`)

  beforeAll(async () => {
    testApp = await createTestApp({
      AUTH_THROTTLE_LIMIT: '10',
      AUTH_THROTTLE_TTL: '1m',
      AUTH_FAILURE_LIMIT: '3',
      AUTH_FAILURE_WINDOW: '15m',
      AUTH_RECOVERY_LIMIT: '2',
      AUTH_RECOVERY_WINDOW: '15m',
      TRUSTED_PROXY_SECRET: PROXY_SECRET,
    })
    for (const email of users) {
      await http()
        .post('/v1/auth/register')
        .send({ email, fullName: 'Usuario Prueba', password: PASSWORD })
        .expect(201)
    }
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('20 usuarios distintos entran en el mismo minuto a través del intermediario sin 429', async () => {
    const statuses = await Promise.all(
      users.map((email, i) =>
        viaProxy('/v1/auth/login', `198.51.100.${i + 1}`)
          .send({ email, password: PASSWORD })
          .then((response) => response.status),
      ),
    )
    expect(statuses).toEqual(users.map(() => 200))
  })

  it('los inicios de sesión exitosos no consumen el cupo de fallos', async () => {
    const [email] = users
    for (let i = 0; i < 5; i++) {
      await viaProxy('/v1/auth/login', '198.51.100.200')
        .send({ email, password: PASSWORD })
        .expect(200)
    }
    // Un error y luego el acierto: el acierto borra el contador.
    for (let round = 0; round < 2; round++) {
      await viaProxy('/v1/auth/login', '198.51.100.201')
        .send({ email, password: 'Incorrecta-1' })
        .expect(401)
      await viaProxy('/v1/auth/login', '198.51.100.201')
        .send({ email, password: 'Incorrecta-1' })
        .expect(401)
      await viaProxy('/v1/auth/login', '198.51.100.201')
        .send({ email, password: PASSWORD })
        .expect(200)
    }
  })

  it('un atacante contra una cuenta recibe 429 con Retry-After sin afectar a nadie más', async () => {
    const victim = users[1]
    const attacker = '203.0.113.66'
    for (let i = 0; i < 3; i++) {
      await viaProxy('/v1/auth/login', attacker)
        .send({ email: victim, password: `Incorrecta-${i}` })
        .expect(401)
    }
    const blocked = await viaProxy('/v1/auth/login', attacker)
      .send({ email: victim.toUpperCase(), password: PASSWORD })
      .expect(429)
    expect(blocked.body).toMatchObject({
      statusCode: 429,
      code: 'TOO_MANY_REQUESTS',
      details: { retryAfterSeconds: expect.any(Number) as number },
    })
    expect(blocked.body.message).toMatch(
      /^Demasiados intentos fallidos con este correo\. Espera 15 minutos/,
    )
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(800)

    // La víctima desde su red y otro usuario desde la red del atacante siguen entrando.
    await viaProxy('/v1/auth/login', '198.51.100.77')
      .send({ email: victim, password: PASSWORD })
      .expect(200)
    await viaProxy('/v1/auth/login', attacker)
      .send({ email: users[2], password: PASSWORD })
      .expect(200)
  })

  it('el límite holgado por IP también responde 429 con Retry-After', async () => {
    const ip = '203.0.113.10'
    for (let i = 0; i < 10; i++) {
      await viaProxy('/v1/auth/login', ip).send({ email: users[3], password: PASSWORD }).expect(200)
    }
    const blocked = await viaProxy('/v1/auth/login', ip)
      .send({ email: users[3], password: PASSWORD })
      .expect(429)
    expect(blocked.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    expect(blocked.body.message).toMatch(
      /^Demasiados intentos\. Espera \d+ (segundos?|minutos?) e inténtalo de nuevo\.$/,
    )
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0)
  })

  it('ignora X-Forwarded-For falsificado sin el secreto (o con otro secreto)', async () => {
    // Todas cuentan contra 127.0.0.1 aunque cada una diga venir de una IP distinta.
    for (let i = 0; i < 10; i++) {
      await http()
        .post('/v1/auth/login')
        .set('X-Forwarded-For', `192.0.2.${i + 1}`)
        .set('X-Proxy-Secret', i % 2 === 0 ? 'otro-secreto-que-no-es-el-del-intermediario' : '')
        .send({ email: users[4], password: PASSWORD })
        .expect(200)
    }
    await http()
      .post('/v1/auth/login')
      .set('X-Forwarded-For', '192.0.2.99')
      .send({ email: users[4], password: PASSWORD })
      .expect(429)
  })

  it('forgot se limita por correo + IP y no bloquea otros correos', async () => {
    const ip = '198.51.100.150'
    for (let i = 0; i < 2; i++) {
      await viaProxy('/v1/auth/password/forgot', ip).send({ email: users[5] }).expect(202)
    }
    const blocked = await viaProxy('/v1/auth/password/forgot', ip)
      .send({ email: users[5] })
      .expect(429)
    expect(blocked.headers['retry-after']).toBeDefined()
    await viaProxy('/v1/auth/password/forgot', ip).send({ email: users[6] }).expect(202)
  })

  it('las rutas sin throttling no se ven afectadas', async () => {
    await http().get('/v1/health').expect(200)
  })
})
