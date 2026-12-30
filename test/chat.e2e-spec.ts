import { randomUUID } from 'node:crypto'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { D1, D2, eventually, orderFlow, type DemoUser } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

interface ChatPage {
  items: Array<{
    id: string
    mine: boolean
    body: string
    quickReply: string | null
    author: { role: string }
  }>
  nextAfter: string | null
  window: string
  canWrite: boolean
  unreadCount: number
  quickReplies: Array<{ code: string; text: string }>
}
interface ErrorBody {
  code: string
}
interface CourierDetail {
  customer: { name: string; phone: string | null }
  destination: Record<string, unknown>
}

/** Chat y llamada durante la entrega, teléfono obligatorio y vivienda (Fase 11, bloque B). */
describe('Contacto durante la entrega (e2e)', () => {
  let testApp: TestApp
  let flow: ReturnType<typeof orderFlow>
  const http = () => flow.http()
  const auth = (who: DemoUser) => flow.auth(who)

  const customerChat = (orderId: string, who: DemoUser = 'camila') =>
    http().get(`/v1/orders/${orderId}/chat/messages`).set(auth(who))
  const customerSend = (orderId: string, body: object, who: DemoUser = 'camila') =>
    http().post(`/v1/orders/${orderId}/chat/messages`).set(auth(who)).send(body)
  const courierChat = (orderId: string, who: DemoUser) =>
    http().get(`/v1/courier/me/deliveries/${orderId}/chat/messages`).set(auth(who))
  const courierSend = (orderId: string, who: DemoUser, body: object) =>
    http().post(`/v1/courier/me/deliveries/${orderId}/chat/messages`).set(auth(who)).send(body)
  const courierDetail = async (orderId: string, who: DemoUser) =>
    (await http().get(`/v1/courier/me/deliveries/${orderId}`).set(auth(who)).expect(200))
      .body as CourierDetail
  const codeOf = (response: { body: unknown }) => (response.body as ErrorBody).code

  beforeAll(async () => {
    testApp = await createTestApp({ CHAT_MESSAGE_LIMIT: '3' })
    flow = orderFlow(testApp)
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    await flow.loginAll()
  })

  beforeEach(async () => {
    await flow.sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [
      [demoId('p1'), demoId('p5')],
    ])
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('antes de la recogida no hay chat, ni llamada, ni teléfono', async () => {
    const order = await flow.paidOrder()
    expect(codeOf(await customerChat(order.id).expect(409))).toBe('CHAT_NOT_OPEN')
    expect(
      codeOf(await courierSend(order.id, 'courier', { quickReply: 'ON_MY_WAY' }).expect(409)),
    ).toBe('CHAT_NOT_OPEN')
    await http()
      .post(`/v1/courier/me/deliveries/${order.id}/call-attempts`)
      .set(auth('courier'))
      .expect(409)
    expect((await courierDetail(order.id, 'courier')).customer.phone).toBeNull()
  })

  it('en camino: conversan los dos, con avisos, no leídos y cursor; luego queda en solo lectura', async () => {
    const order = await flow.paidOrder()
    await flow.toOnTheWay(order)

    // Teléfono: solo en el detalle activo, nunca en la lista.
    expect((await courierDetail(order.id, 'courier')).customer).toEqual({
      name: 'Camila Ramírez',
      phone: '3100000001',
    })
    const list = await http().get('/v1/courier/me/deliveries').set(auth('courier')).expect(200)
    const row = (list.body as { items: Array<{ orderId: string } & CourierDetail> }).items.find(
      (item) => item.orderId === order.id,
    )
    expect(row?.customer.phone).toBeNull()
    const call = await http()
      .post(`/v1/courier/me/deliveries/${order.id}/call-attempts`)
      .set(auth('courier'))
      .expect(201)
    expect((call.body as { attemptedAt: string }).attemptedAt).toBeTruthy()

    const sent = await courierSend(order.id, 'courier', { quickReply: 'ARRIVED' }).expect(201)
    expect(sent.body).toMatchObject({ mine: true, quickReply: 'ARRIVED', body: 'Ya llegué' })
    await eventually(async () => {
      const [{ n }] = await flow.sql<Array<{ n: string }>>(
        'SELECT count(*) AS n FROM notification WHERE order_id = $1 AND message = $2',
        [order.id, `${order.orderNumber}: tu domiciliario escribió «Ya llegué».`],
      )
      expect(Number(n)).toBe(1)
    })

    const customerView = (await customerChat(order.id).expect(200)).body as ChatPage
    expect(customerView).toMatchObject({ window: 'OPEN', canWrite: true, unreadCount: 1 })
    expect(customerView.items).toEqual([
      expect.objectContaining({
        mine: false,
        body: 'Ya llegué',
        author: expect.objectContaining({ role: 'COURIER' }),
      }),
    ])
    expect(customerView.quickReplies.map((reply) => reply.code)).toEqual([
      'COMING_DOWN',
      'LET_IN',
      'ONE_MOMENT',
    ])
    // Validaciones: mensaje rápido del otro rol, vacío, o los dos a la vez.
    expect(codeOf(await customerSend(order.id, { quickReply: 'ARRIVED' }).expect(422))).toBe(
      'QUICK_REPLY_NOT_ALLOWED',
    )
    await customerSend(order.id, { text: '   ' }).expect(400)
    await customerSend(order.id, { quickReply: 'COMING_DOWN', text: 'hola' }).expect(400)
    await customerSend(order.id, { text: 'x'.repeat(501) }).expect(400)
    await customerSend(order.id, { text: 'Bajo en 2 minutos, torre 3.' }).expect(201)

    await http().post(`/v1/orders/${order.id}/chat/read`).set(auth('camila')).expect(200)
    const unread = await http()
      .get(`/v1/orders/${order.id}/chat/unread-count`)
      .set(auth('camila'))
      .expect(200)
    expect(unread.body).toEqual({ unreadCount: 0 })
    const courierView = (await courierChat(order.id, 'courier').expect(200)).body as ChatPage
    expect(courierView.unreadCount).toBe(1)
    const newer = (
      await http()
        .get(`/v1/courier/me/deliveries/${order.id}/chat/messages?after=${courierView.items[0].id}`)
        .set(auth('courier'))
        .expect(200)
    ).body as ChatPage
    expect(newer.items.map((item) => item.body)).toEqual(['Bajo en 2 minutos, torre 3.'])

    // Nadie más lo ve: otro cliente, el restaurante, otro domiciliario, ni el admin sin un caso.
    await customerChat(order.id, 'laura').expect(404)
    await customerChat(order.id, 'restaurant').expect(403)
    await courierChat(order.id, 'courier2').expect(404)
    const admin = await http()
      .get(`/v1/admin/orders/${order.id}/chat/messages`)
      .set(auth('admin'))
      .expect(403)
    expect(codeOf(admin)).toBe('CHAT_NOT_AVAILABLE')

    // Con una novedad del domiciliario durante la entrega, el admin puede leerlo (solo lectura).
    const incident = await http()
      .post('/v1/courier/me/incidents')
      .set(auth('courier'))
      .send({ type: 'VEHICLE_BREAKDOWN', note: 'Se pinchó la llanta, voy caminando.' })
      .expect(201)
    const adminView = (
      await http().get(`/v1/admin/orders/${order.id}/chat/messages`).set(auth('admin')).expect(200)
    ).body as ChatPage
    expect(adminView).toMatchObject({ canWrite: false, unreadCount: 0, quickReplies: [] })
    expect(adminView.items).toHaveLength(2)
    await http()
      .post(`/v1/courier/me/incidents/${(incident.body as { id: string }).id}/resolve`)
      .set(auth('courier'))
      .expect(200)

    // Entregado: solo lectura para los dos; el teléfono ya no sale.
    const detail = await http().get(`/v1/orders/${order.id}`).set(auth('camila')).expect(200)
    const qr = (detail.body as { delivery: { deliveryQr: string } }).delivery.deliveryQr
    await flow.courierPost(order, 'complete', { qr }).expect(200)
    const closed = (await customerChat(order.id).expect(200)).body as ChatPage
    expect(closed).toMatchObject({ window: 'CLOSED', canWrite: false })
    expect(closed.items).toHaveLength(2)
    expect(codeOf(await customerSend(order.id, { text: 'Gracias' }).expect(409))).toBe(
      'CHAT_CLOSED',
    )
    expect(((await courierChat(order.id, 'courier').expect(200)).body as ChatPage).canWrite).toBe(
      false,
    )
    expect(codeOf(await courierSend(order.id, 'courier', { text: 'Gracias' }).expect(409))).toBe(
      'CHAT_CLOSED',
    )
    await http()
      .post(`/v1/courier/me/deliveries/${order.id}/call-attempts`)
      .set(auth('courier'))
      .expect(409)
    expect((await courierDetail(order.id, 'courier')).customer.phone).toBeNull()
    const [{ n }] = await flow.sql<Array<{ n: string }>>(
      'SELECT count(*) AS n FROM delivery_call_attempt WHERE order_id = $1',
      [order.id],
    )
    expect(Number(n)).toBe(1)
  })

  it('reasignado antes de la recogida: el anterior pierde el acceso; el nuevo conversa', async () => {
    const order = await flow.paidOrder('camila', 1, D1)
    await flow.sql('UPDATE courier SET available = true WHERE id = $1', [D2])
    await http()
      .put(`/v1/admin/orders/${order.id}/courier`)
      .set(auth('admin'))
      .send({ courierId: D2 })
      .expect(200)
    const reassigned = { ...order, courier: 'courier2' as DemoUser }
    await flow.toOnTheWay(reassigned)
    await courierSend(order.id, 'courier2', { quickReply: 'ON_MY_WAY' }).expect(201)
    await courierChat(order.id, 'courier').expect(404)
    await courierSend(order.id, 'courier', { text: 'hola' }).expect(404)
    await http().get(`/v1/courier/me/deliveries/${order.id}`).set(auth('courier')).expect(404)
    expect((await courierDetail(order.id, 'courier2')).customer.phone).toBe('3100000001')
    await flow.sql('UPDATE courier SET available = (id = $1)', [D1])
  })

  it('límite de mensajes por usuario y pedido: 429 con Retry-After', async () => {
    const order = await flow.paidOrder()
    await flow.toOnTheWay(order)
    for (let i = 0; i < 3; i++) {
      await courierSend(order.id, 'courier', { text: `Mensaje ${i}` }).expect(201)
    }
    const limited = await courierSend(order.id, 'courier', { text: 'Uno más' }).expect(429)
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
    expect(codeOf(limited)).toBe('TOO_MANY_REQUESTS')
    // El otro participante tiene su propio cupo.
    await customerSend(order.id, { quickReply: 'ONE_MOMENT' }).expect(201)
  })

  it('teléfono obligatorio para comprar; se agrega y se valida en /me', async () => {
    await http().patch('/v1/me').set(auth('laura')).send({ phone: '12345' }).expect(400)
    const cleared = await http()
      .patch('/v1/me')
      .set(auth('laura'))
      .send({ phone: null })
      .expect(200)
    expect((cleared.body as { phone: string | null }).phone).toBeNull()
    await http()
      .post('/v1/cart/items')
      .set(auth('laura'))
      .send({ type: 'PRODUCT', productId: demoId('p1') })
      .expect(201)
    const addresses = (await http().get('/v1/me/addresses').set(auth('laura')).expect(200))
      .body as Array<{ id: string }>
    let addressId = addresses[0]?.id
    if (!addressId) {
      const created = await http()
        .post('/v1/me/addresses')
        .set(auth('laura'))
        .send({
          label: 'Casa',
          cityId: '4779d7bf-e0d4-50c4-ab81-2ac52d96496c',
          sector: 'Centro',
          addressLine: 'Calle 20 #14-10',
          latitude: 4.5389,
          longitude: -75.6725,
        })
        .expect(201)
      addressId = (created.body as { id: string }).id
    }
    const blocked = await http()
      .post('/v1/checkouts')
      .set(auth('laura'))
      .set('Idempotency-Key', randomUUID())
      .send({ addressId, mode: 'ASAP' })
      .expect(422)
    expect(codeOf(blocked)).toBe('PHONE_REQUIRED')

    const me = await http()
      .patch('/v1/me')
      .set(auth('laura'))
      .send({ phone: '+57 310 000-0002' })
      .expect(200)
    expect((me.body as { phone: string }).phone).toBe('3100000002')
    await flow.checkout('laura')
  })

  it('el detalle de vivienda viaja con la entrega: lo ven el cliente y el domiciliario, no el restaurante', async () => {
    const housing = {
      housingType: 'COMPLEX',
      complexName: 'Conjunto Los Robles',
      tower: '3',
      apartment: '502',
      gateInstructions: 'Timbrar al 502',
    }
    const address = await http()
      .patch(`/v1/me/addresses/${demoId('a1')}`)
      .set(auth('camila'))
      .send(housing)
      .expect(200)
    expect(address.body).toMatchObject(housing)
    await http()
      .patch(`/v1/me/addresses/${demoId('a1')}`)
      .set(auth('camila'))
      .send({ housingType: 'CASTILLO' })
      .expect(400)
    try {
      const order = await flow.paidOrder()
      expect((await courierDetail(order.id, 'courier')).destination).toMatchObject(housing)
      const customer = await http().get(`/v1/orders/${order.id}`).set(auth('camila')).expect(200)
      expect((customer.body as { destination: object }).destination).toMatchObject(housing)
      const restaurant = await http()
        .get(`/v1/restaurant/me/orders/${order.id}`)
        .set(auth('restaurant'))
        .expect(200)
      expect(JSON.stringify((restaurant.body as { destination: object }).destination)).not.toMatch(
        /Robles|502/,
      )
    } finally {
      await http()
        .patch(`/v1/me/addresses/${demoId('a1')}`)
        .set(auth('camila'))
        .send({
          housingType: null,
          complexName: '',
          tower: null,
          apartment: null,
          gateInstructions: null,
        })
        .expect(200)
    }
  })
})
