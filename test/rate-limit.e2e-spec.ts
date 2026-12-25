import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { orderFlow } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

// Archivo propio: AppModule arranca con límites bajos para las rutas sensibles.
describe('Rate limiting de rutas sensibles por IP y por usuario (e2e)', () => {
  let testApp: TestApp
  let flow: ReturnType<typeof orderFlow>
  const upload = (who: 'camila' | 'laura') =>
    flow
      .http()
      .post('/v1/reviews/photo-uploads')
      .set(flow.auth(who))
      .send({ contentType: 'image/png', sizeBytes: 10 })

  beforeAll(async () => {
    testApp = await createTestApp({
      SENSITIVE_THROTTLE_IP_LIMIT: '5',
      SENSITIVE_THROTTLE_USER_LIMIT: '2',
      SENSITIVE_THROTTLE_TTL: '1m',
    })
    flow = orderFlow(testApp)
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    await flow.loginAll()
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('por usuario: el tercer pedido de URL de Camila es 429; Laura (misma IP) sigue', async () => {
    await upload('camila').expect(201)
    await upload('camila').expect(201)
    const blocked = await upload('camila').expect(429)
    expect(blocked.body).toMatchObject({ statusCode: 429, code: 'TOO_MANY_REQUESTS' })
    await upload('laura').expect(201)
  })

  it('por IP: el webhook (sin sesión) se corta al superar el límite de la IP', async () => {
    const webhook = () => flow.http().post('/v1/webhooks/wompi').send({})
    for (let i = 0; i < 5; i++) {
      const response = await webhook()
      expect(response.status).not.toBe(429)
    }
    await webhook().expect(429)
  })

  it('las rutas sin límite no se ven afectadas', async () => {
    await flow.http().get('/v1/notifications').set(flow.auth('camila')).expect(200)
    await flow.http().get('/v1/health').expect(200)
  })
})
