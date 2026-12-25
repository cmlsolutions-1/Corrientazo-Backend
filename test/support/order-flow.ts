import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { bogotaDate } from '../../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../../src/database/seeds/demo-data.js'
import { demoId } from '../../src/database/seeds/demo-id.js'
import type { TestApp } from './test-app.js'

const DAY = 86_400_000

/** Correos de los usuarios demo que usan las pruebas de flujo completo. */
export const DEMO_USERS = {
  camila: 'cliente@corrientazo.demo',
  laura: 'laura@corrientazo.demo',
  restaurant: 'restaurante@corrientazo.demo',
  restaurant2: 'restaurante2@corrientazo.demo',
  courier: 'domiciliario@corrientazo.demo',
  courier2: 'domiciliario2@corrientazo.demo',
  admin: 'admin@corrientazo.demo',
} as const
export type DemoUser = keyof typeof DEMO_USERS

export const P = (n: number) => demoId(`p${n}`)
export const D1 = demoId('d1')
export const D2 = demoId('d2')

const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

/**
 * Pasos del flujo de un pedido por la API (carrito → checkout → recaudo → QR), compartidos por las
 * pruebas e2e que necesitan pedidos reales. `tokens` se llena con `loginAll`.
 */
export function orderFlow(testApp: TestApp) {
  const tokens = {} as Record<DemoUser, string>
  const http = () => request(testApp.app.getHttpServer())
  const auth = (who: DemoUser) => ({ Authorization: `Bearer ${tokens[who]}` })
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const courierOf: Record<string, DemoUser> = { [D1]: 'courier', [D2]: 'courier2' }
  const restaurantOf = (product: number): DemoUser => (product === 5 ? 'restaurant2' : 'restaurant')

  async function loginAll() {
    for (const [who, email] of Object.entries(DEMO_USERS)) {
      const response = await http()
        .post('/v1/auth/login')
        .send({ email, password: DEMO_PASSWORD })
        .expect(200)
      tokens[who as DemoUser] = (response.body as { accessToken: string }).accessToken
    }
  }

  /** Compra de `customer` con la pasarela (cobro PENDING), asignada a `courierId`. */
  async function checkout(customer: DemoUser = 'camila', product = 1, courierId = D1) {
    await sql('UPDATE courier SET available = (id = $1)', [courierId])
    await http()
      .post('/v1/cart/items')
      .set(auth(customer))
      .send({ type: 'PRODUCT', productId: P(product) })
      .expect(201)
    const response = await http()
      .post('/v1/checkouts')
      .set(auth(customer))
      .set('Idempotency-Key', randomUUID())
      .send({
        addressId: await addressOf(customer),
        mode: 'SCHEDULED',
        requestedFor: bogotaAt(2, '12:30'),
      })
      .expect(201)
    const body = response.body as { id: string; orders: Array<{ id: string; orderNumber: string }> }
    return {
      id: body.orders[0].id,
      orderNumber: body.orders[0].orderNumber,
      checkoutId: body.id,
      courier: courierOf[courierId],
      restaurant: restaurantOf(product),
      customer,
    }
  }
  type Order = Awaited<ReturnType<typeof checkout>>

  async function addressOf(customer: DemoUser): Promise<string> {
    if (customer === 'camila') return demoId('a1')
    const response = await http().get('/v1/me/addresses').set(auth(customer)).expect(200)
    const list = response.body as Array<{ id: string }>
    if (list.length) return list[0].id
    const created = await http()
      .post('/v1/me/addresses')
      .set(auth(customer))
      .send({
        label: 'Casa',
        cityId: '4779d7bf-e0d4-50c4-ab81-2ac52d96496c',
        sector: 'Centro',
        addressLine: 'Calle 20 #14-10',
        latitude: 4.5389,
        longitude: -75.6725,
      })
      .expect(201)
    return (created.body as { id: string }).id
  }

  async function paidOrder(customer: DemoUser = 'camila', product = 1, courierId = D1) {
    const order = await checkout(customer, product, courierId)
    await http()
      .post(`/v1/admin/checkouts/${order.checkoutId}/collection`)
      .set(auth('admin'))
      .send({ reference: `RECAUDO-${randomUUID()}` })
      .expect(200)
    return order
  }

  const courierPost = (order: Order, action: string, body: object = {}) =>
    http()
      .post(`/v1/courier/me/deliveries/${order.id}/${action}`)
      .set(auth(order.courier))
      .send(body)

  async function toOnTheWay(order: Order) {
    await courierPost(order, 'accept').expect(200)
    for (const to of ['CONFIRMED', 'PREPARING', 'READY']) {
      await http()
        .post(`/v1/restaurant/me/orders/${order.id}/transitions`)
        .set(auth(order.restaurant))
        .send({ to })
        .expect(200)
    }
    const detail = await http()
      .get(`/v1/restaurant/me/orders/${order.id}`)
      .set(auth(order.restaurant))
      .expect(200)
    const qr = (detail.body as { delivery: { pickupQr: string } }).delivery.pickupQr
    await courierPost(order, 'pickup', { qr }).expect(200)
  }

  /** Pedido entregado con los dos QR. */
  async function deliveredOrder(customer: DemoUser = 'camila', product = 1, courierId = D1) {
    const order = await paidOrder(customer, product, courierId)
    await toOnTheWay(order)
    const detail = await http().get(`/v1/orders/${order.id}`).set(auth(customer)).expect(200)
    const qr = (detail.body as { delivery: { deliveryQr: string } }).delivery.deliveryQr
    await courierPost(order, 'complete', { qr }).expect(200)
    return order
  }

  return {
    tokens,
    http,
    auth,
    sql,
    loginAll,
    checkout,
    paidOrder,
    toOnTheWay,
    deliveredOrder,
    courierPost,
  }
}

/** Espera a que `check` deje de fallar (los avisos se crean después de responder). */
export async function eventually<T>(check: () => Promise<T>, timeoutMs = 5000): Promise<T> {
  const started = Date.now()
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
}
