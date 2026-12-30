import { randomUUID } from 'node:crypto'
import { EventEmitter2 } from '@nestjs/event-emitter'
import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { DELIVERY_EVENTS } from '../src/modules/logistics/events/delivery-events.js'
import { eventually } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const ARMENIA = '4779d7bf-e0d4-50c4-ab81-2ac52d96496c'
const P = (n: number) => demoId(`p${n}`)
const D1 = demoId('d1')
const D2 = demoId('d2')
const D3 = demoId('d3')
const DAY = 86_400_000
/** Un token QR (40 hex) en cualquier parte de un JSON. */
const TOKEN = /[0-9a-f]{40}/

interface ErrorBody {
  code: string
  message: string
  details?: { blockers?: Array<{ code: string }> }
}
interface CustomerDetail {
  id: string
  status: string
  delivery: {
    assignmentStatus: string
    courier: { name: string } | null
    pickedUpAt: string | null
    deliveredAt: string | null
    deliveryQr: string | null
  } | null
  history: Array<{ type: string; description: string }>
}
interface RestaurantDetail {
  status: string
  delivery: { assignmentStatus: string; courier: { name: string } | null; pickupQr: string | null }
}
interface CourierDelivery {
  orderId: string
  status: string
  assignmentStatus: string
  deliveryCommissionPct: string
  courierNet: string
  restaurant: { name: string; address: string }
  destination: { label: string }
}
interface Page<T> {
  items: T[]
  total: number
}

const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

describe('Logística (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}
  const addressOf: Record<string, string> = {}
  const tokenOfCourier: Record<string, string> = {}
  const lunch = bogotaAt(2, '12:30')

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })
  const count = async (query: string, params: unknown[] = []) =>
    Number((await sql<Array<{ n: string }>>(query, params))[0].n)
  const setAvailable = (courierId: string, available: boolean) =>
    sql('UPDATE courier SET available = $2 WHERE id = $1', [courierId, available])

  const checkout = async (who: string, product = 1) => {
    await http()
      .post('/v1/cart/items')
      .set(auth(who))
      .send({ type: 'PRODUCT', productId: P(product) })
      .expect(201)
    return http()
      .post('/v1/checkouts')
      .set(auth(who))
      .set('Idempotency-Key', randomUUID())
      .send({ addressId: addressOf[who], mode: 'SCHEDULED', requestedFor: lunch })
  }
  /** Un pedido de r1 y el domiciliario al que quedó asignado. */
  const order = async (who = 'camila', product = 1) => {
    const response = await checkout(who, product)
    expect(response.status).toBe(201)
    const body = response.body as { id: string; orders: Array<{ id: string }> }
    const id = body.orders[0].id
    // D-15: el restaurante solo prepara pedidos pagados; el admin corrobora el recaudo.
    await http()
      .post(`/v1/admin/checkouts/${body.id}/collection`)
      .set(auth('admin'))
      .send({ reference: `RECAUDO-${randomUUID()}` })
      .expect(200)
    const [row] = await sql<Array<{ courier_id: string | null }>>(
      'SELECT courier_id FROM delivery WHERE order_id = $1',
      [id],
    )
    return { id, courierId: row.courier_id, courier: tokenOfCourier[row.courier_id ?? ''] }
  }
  const customerDetail = async (id: string, who = 'camila') =>
    (await http().get(`/v1/orders/${id}`).set(auth(who)).expect(200)).body as CustomerDetail
  const restaurantDetail = async (id: string) =>
    (await http().get(`/v1/restaurant/me/orders/${id}`).set(auth('restaurant')).expect(200))
      .body as RestaurantDetail
  const transition = (id: string, to: string) =>
    http()
      .post(`/v1/restaurant/me/orders/${id}/transitions`)
      .set(auth('restaurant'))
      .send({ to })
      .expect(200)
  const toReady = async (id: string) => {
    for (const to of ['CONFIRMED', 'PREPARING', 'READY']) await transition(id, to)
  }
  const courierPost = (who: string, id: string, action: string, body: object = {}) =>
    http().post(`/v1/courier/me/deliveries/${id}/${action}`).set(auth(who)).send(body)
  /** Lleva un pedido hasta EN_CAMINO y devuelve su QR de entrega. */
  const onTheWay = async (who = 'camila') => {
    const created = await order(who)
    await courierPost(created.courier, created.id, 'accept').expect(200)
    await toReady(created.id)
    const pickupQr = (await restaurantDetail(created.id)).delivery.pickupQr!
    await courierPost(created.courier, created.id, 'pickup', { qr: pickupQr }).expect(200)
    const deliveryQr = (await customerDetail(created.id, who)).delivery!.deliveryQr!
    return { ...created, pickupQr, deliveryQr }
  }
  const assign = (id: string, courierId: string | null) =>
    http().put(`/v1/admin/orders/${id}/courier`).set(auth('admin')).send({ courierId })

  async function login(email: string): Promise<string> {
    const response = await http()
      .post('/v1/auth/login')
      .send({ email, password: DEMO_PASSWORD })
      .expect(200)
    return (response.body as { accessToken: string }).accessToken
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    app = testApp.app
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    const users = {
      camila: 'cliente@corrientazo.demo',
      laura: 'laura@corrientazo.demo',
      mariana: 'mariana@corrientazo.demo',
      restaurant: 'restaurante@corrientazo.demo',
      restaurant2: 'restaurante2@corrientazo.demo',
      courier: 'domiciliario@corrientazo.demo',
      courier2: 'domiciliario2@corrientazo.demo',
      courier3: 'moto3@corrientazo.demo',
      admin: 'admin@corrientazo.demo',
    }
    for (const [who, email] of Object.entries(users)) tokens[who] = await login(email)
    Object.assign(tokenOfCourier, { [D1]: 'courier', [D2]: 'courier2', [D3]: 'courier3' })
    addressOf.camila = demoId('a1')
    for (const who of ['laura', 'mariana']) {
      const response = await http()
        .post('/v1/me/addresses')
        .set(auth(who))
        .send({
          label: 'Casa',
          cityId: ARMENIA,
          sector: 'Centro',
          addressLine: 'Calle 20 #14-10',
          latitude: 4.5389,
          longitude: -75.6725,
        })
        .expect(201)
      addressOf[who] = (response.body as { id: string }).id
    }
  })

  // Muchos pedidos de los mismos productos: que el inventario no sea el que falle.
  beforeEach(async () => {
    await sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [[P(1), P(2)]])
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('flujo completo', () => {
    it('checkout → asignación → aceptar → READY → recoger → EN_CAMINO → ubicación → entregar', async () => {
      // 1. Checkout: asigna al más cercano al restaurante (d1, sin carga).
      const created = await order()
      expect(created.courierId).toBe(D1)
      const [delivery] = await sql<
        Array<{ assignment_status: string; address_label: string; distance_km: string }>
      >('SELECT assignment_status, address_label, distance_km FROM delivery WHERE order_id = $1', [
        created.id,
      ])
      expect(delivery.assignment_status).toBe('ASSIGNED')
      expect(delivery.address_label).toBe('Casa')
      expect(Number(delivery.distance_km)).toBeGreaterThan(0)
      // La comisión del domicilio es la del domiciliario asignado.
      const [{ delivery_commission_pct: pct }] = await sql<
        Array<{ delivery_commission_pct: string }>
      >('SELECT delivery_commission_pct FROM customer_order WHERE id = $1', [created.id])
      expect(pct).toBe('10.00')

      // 2. La ruta del domiciliario (sin tokens) y aceptar.
      const route = (await http().get('/v1/courier/me/deliveries').set(auth('courier')).expect(200))
        .body as Page<CourierDelivery>
      const mine = route.items.find((item) => item.orderId === created.id)!
      expect(mine).toMatchObject({ status: 'PENDING', assignmentStatus: 'ASSIGNED' })
      expect(mine.restaurant.address).toBeTruthy()
      await courierPost('courier', created.id, 'accept').expect(200)
      const again = await courierPost('courier', created.id, 'accept').expect(409)
      expect((again.body as ErrorBody).code).toBe('ASSIGNMENT_NOT_PENDING')
      await courierPost('courier', created.id, 'navigation', { provider: 'WAZE' }).expect(204)

      // 3. READY: nace el QR de recogida, solo para el restaurante.
      expect((await restaurantDetail(created.id)).delivery.pickupQr).toBeNull()
      await toReady(created.id)
      const pickupQr = (await restaurantDetail(created.id)).delivery.pickupQr!
      expect(pickupQr).toMatch(new RegExp(`^corrientazo:v1:pickup:${created.id}:[0-9a-f]{40}$`))
      expect((await customerDetail(created.id)).delivery!.deliveryQr).toBeNull()

      // 4. Recoger: EN_CAMINO y el cliente recibe el QR de entrega.
      const picked = await courierPost('courier', created.id, 'pickup', { qr: pickupQr }).expect(
        200,
      )
      expect((picked.body as CourierDelivery).status).toBe('ON_THE_WAY')
      const customer = await customerDetail(created.id)
      expect(customer.status).toBe('ON_THE_WAY')
      const deliveryQr = customer.delivery!.deliveryQr!
      expect(deliveryQr).toMatch(new RegExp(`^corrientazo:v1:delivery:${created.id}:[0-9a-f]{40}$`))
      expect(customer.delivery!.courier).toEqual({ name: 'Juan David' })
      expect((await restaurantDetail(created.id)).delivery.pickupQr).toBeNull()

      // 5. Ubicación en vivo para el cliente del pedido.
      const at = new Date().toISOString()
      await http()
        .put('/v1/courier/me/location')
        .set(auth('courier'))
        .send({ latitude: 4.537123456, longitude: -75.676543, accuracy: 8.25, at })
        .expect(204)
      const location = await http()
        .get(`/v1/orders/${created.id}/courier-location`)
        .set(auth('camila'))
        .expect(200)
      expect(location.body).toEqual({
        latitude: 4.537123,
        longitude: -75.676543,
        accuracy: 8.3,
        at,
      })
      await http().get(`/v1/orders/${created.id}/courier-location`).set(auth('laura')).expect(404)

      // 6. Entregar: DELIVERED, finanzas marcadas y la posición se borra.
      const done = await courierPost('courier', created.id, 'complete', { qr: deliveryQr }).expect(
        200,
      )
      expect((done.body as CourierDelivery).status).toBe('DELIVERED')
      const [row] = await sql<
        Array<{ finances_posted_at: Date | null; current_latitude: string | null }>
      >(
        `SELECT o.finances_posted_at, c.current_latitude FROM customer_order o, courier c
         WHERE o.id = $1 AND c.id = $2`,
        [created.id, D1],
      )
      expect(row.finances_posted_at).not.toBeNull()
      expect(row.current_latitude).toBeNull()
      await http().get(`/v1/orders/${created.id}/courier-location`).set(auth('camila')).expect(404)
      const finished = await customerDetail(created.id)
      expect(finished.delivery!.deliveryQr).toBeNull()
      expect(finished.history.map((event) => event.type)).toEqual([
        'CREATED',
        'COURIER_ASSIGNED',
        'PAYMENT_STATUS_CHANGED', // D-15: pagado antes de que el restaurante confirme
        'ASSIGNMENT_ACCEPTED',
        'NAVIGATION_STARTED',
        'STATUS_CHANGED',
        'STATUS_CHANGED',
        'STATUS_CHANGED',
        'STATUS_CHANGED',
        'PICKUP_VERIFIED',
        'STATUS_CHANGED',
        'DELIVERY_VERIFIED',
      ])

      const history = (
        await http()
          .get('/v1/courier/me/deliveries')
          .query({ scope: 'history' })
          .set(auth('courier'))
          .expect(200)
      ).body as Page<CourierDelivery>
      expect(history.items.map((item) => item.orderId)).toContain(created.id)
    })
  })

  describe('QR', () => {
    it('rechaza un QR inválido, de otra etapa o de otro pedido sin cambiar nada', async () => {
      const first = await order()
      const second = await order('laura')
      for (const created of [first, second]) {
        await courierPost(created.courier, created.id, 'accept').expect(200)
        await toReady(created.id)
      }
      const firstQr = (await restaurantDetail(first.id)).delivery.pickupQr!
      const secondQr = (await restaurantDetail(second.id)).delivery.pickupQr!
      const wrong = [
        'hola',
        firstQr.replace(':pickup:', ':delivery:'),
        secondQr,
        firstQr.slice(0, -1) + (firstQr.endsWith('0') ? '1' : '0'),
      ]
      for (const qr of wrong) {
        const response = await courierPost(first.courier, first.id, 'pickup', { qr }).expect(422)
        expect((response.body as ErrorBody).code).toBe('INVALID_QR')
      }
      expect((await restaurantDetail(first.id)).status).toBe('READY')
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event
           WHERE order_id = $1 AND event_type = 'PICKUP_VERIFIED'`,
          [first.id],
        ),
      ).toBe(0)
      // Entregar antes de recoger: 409.
      const early = await courierPost(first.courier, first.id, 'complete', { qr: firstQr })
      expect(early.status).toBe(409)
      expect((early.body as ErrorBody).code).toBe('ORDER_NOT_ON_THE_WAY')
    })

    it('doble escaneo simultáneo: uno gana y el otro no cambia nada', async () => {
      const created = await order()
      await courierPost(created.courier, created.id, 'accept').expect(200)
      await toReady(created.id)
      const qr = (await restaurantDetail(created.id)).delivery.pickupQr!
      const results = await Promise.all([
        courierPost(created.courier, created.id, 'pickup', { qr }),
        courierPost(created.courier, created.id, 'pickup', { qr }),
      ])
      expect(results.map((result) => result.status).sort()).toEqual([200, 409])
      const deliveryQr = (await customerDetail(created.id)).delivery!.deliveryQr
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event WHERE order_id = $1
           AND event_type IN ('PICKUP_VERIFIED', 'STATUS_CHANGED') AND (to_status = 'ON_THE_WAY'
             OR event_type = 'PICKUP_VERIFIED')`,
          [created.id],
        ),
      ).toBe(2)
      // Lo mismo al entregar.
      const deliveries = await Promise.all([
        courierPost(created.courier, created.id, 'complete', { qr: deliveryQr }),
        courierPost(created.courier, created.id, 'complete', { qr: deliveryQr }),
      ])
      expect(deliveries.map((result) => result.status).sort()).toEqual([200, 409])
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event
           WHERE order_id = $1 AND event_type = 'DELIVERY_VERIFIED'`,
          [created.id],
        ),
      ).toBe(1)
    })

    it('los tokens solo salen al rol que los muestra', async () => {
      const created = await onTheWay()
      const [tokensRow] = await sql<Array<{ pickup_qr_token: string; delivery_qr_token: string }>>(
        'SELECT pickup_qr_token, delivery_qr_token FROM delivery WHERE order_id = $1',
        [created.id],
      )
      const bodies = {
        courierList: (await http().get('/v1/courier/me/deliveries').set(auth(created.courier)))
          .text,
        courierDetail: (
          await http().get(`/v1/courier/me/deliveries/${created.id}`).set(auth(created.courier))
        ).text,
        restaurantList: (await http().get('/v1/restaurant/me/orders').set(auth('restaurant'))).text,
        restaurantDetail: (
          await http().get(`/v1/restaurant/me/orders/${created.id}`).set(auth('restaurant'))
        ).text,
        customerList: (await http().get('/v1/orders').set(auth('camila'))).text,
        customerDetail: (await http().get(`/v1/orders/${created.id}`).set(auth('camila'))).text,
        admin: (await assign(created.id, D2)).text,
      }
      for (const [where, text] of Object.entries(bodies)) {
        expect(text, where).not.toContain(tokensRow.pickup_qr_token)
        if (where !== 'customerDetail') {
          expect(text, where).not.toContain(tokensRow.delivery_qr_token)
        }
      }
      expect(bodies.courierList).not.toMatch(TOKEN)
      expect(bodies.customerDetail).toContain(tokensRow.delivery_qr_token)
    })
  })

  describe('asignación automática', () => {
    it('dos checkouts simultáneos con un solo domiciliario disponible: ambos quedan con él', async () => {
      await setAvailable(D2, false)
      try {
        for (const who of ['laura', 'mariana']) {
          await http()
            .post('/v1/cart/items')
            .set(auth(who))
            .send({ type: 'PRODUCT', productId: P(2) })
            .expect(201)
        }
        const loadBefore = await count(
          `SELECT count(*) AS n FROM delivery d JOIN customer_order o ON o.id = d.order_id
           WHERE d.courier_id = $1 AND o.status IN ('PENDING','CONFIRMED','PREPARING','READY','ON_THE_WAY')`,
          [D1],
        )
        const results = await Promise.all(
          ['laura', 'mariana'].map((who) =>
            http()
              .post('/v1/checkouts')
              .set(auth(who))
              .set('Idempotency-Key', randomUUID())
              .send({ addressId: addressOf[who], mode: 'SCHEDULED', requestedFor: lunch }),
          ),
        )
        expect(results.map((result) => result.status)).toEqual([201, 201])
        const ids = results.map(
          (result) => (result.body as { orders: Array<{ id: string }> }).orders[0].id,
        )
        const rows = await sql<Array<{ courier_id: string }>>(
          'SELECT courier_id FROM delivery WHERE order_id = ANY($1::uuid[])',
          [ids],
        )
        expect(rows.map((row) => row.courier_id)).toEqual([D1, D1])
        const loadAfter = await count(
          `SELECT count(*) AS n FROM delivery d JOIN customer_order o ON o.id = d.order_id
           WHERE d.courier_id = $1 AND o.status IN ('PENDING','CONFIRMED','PREPARING','READY','ON_THE_WAY')`,
          [D1],
        )
        expect(loadAfter).toBe(loadBefore + 2)
      } finally {
        await setAvailable(D2, true)
      }
    })

    it('a igual distancia gana el de menor carga; sin posición va al final', async () => {
      const place = (courierId: string, latitude: string | null, longitude: string | null) =>
        sql(
          `UPDATE courier SET current_latitude = $2, current_longitude = $3,
             location_updated_at = CASE WHEN $2::numeric IS NULL THEN NULL ELSE now() END
           WHERE id = $1`,
          [courierId, latitude, longitude],
        )
      const load = (courierId: string) =>
        count(
          `SELECT count(*) AS n FROM delivery d JOIN customer_order o ON o.id = d.order_id
           WHERE d.courier_id = $1 AND o.status IN ('PENDING','CONFIRMED','PREPARING','READY','ON_THE_WAY')`,
          [courierId],
        )
      // Los dos en la puerta del restaurante (distancia 0): decide la carga.
      await place(D1, '4.533900', '-75.681100')
      await place(D2, '4.533900', '-75.681100')
      const [load1, load2] = [await load(D1), await load(D2)]
      const expected = load1 < load2 ? D1 : load2 < load1 ? D2 : [D1, D2].sort()[0]
      expect((await order('mariana')).courierId).toBe(expected)

      // Sin posición no se mide la distancia: va después de quien sí la tiene, aunque cargue más.
      const [withoutPosition, withPosition] = expected === D1 ? [D1, D2] : [D2, D1]
      await place(withoutPosition, null, null)
      await place(withPosition, '4.551900', '-75.681100') // ~2 km
      expect((await order('mariana')).courierId).toBe(withPosition)
    })

    it('sin domiciliarios disponibles la cotización y el checkout se bloquean (RN-06)', async () => {
      await setAvailable(D1, false)
      await setAvailable(D2, false)
      try {
        await http()
          .post('/v1/cart/items')
          .set(auth('laura'))
          .send({ type: 'PRODUCT', productId: P(1) })
          .expect(201)
        const quote = await http()
          .get('/v1/cart/quote')
          .query({ addressId: addressOf.laura, mode: 'SCHEDULED', requestedFor: lunch })
          .set(auth('laura'))
          .expect(200)
        const body = quote.body as {
          readyToConfirm: boolean
          blocker: { code: string; message: string }
          groups: Array<{ courierAvailable: boolean }>
        }
        expect(body.readyToConfirm).toBe(false)
        expect(body.groups[0].courierAvailable).toBe(false)
        expect(body.blocker).toEqual({
          code: 'NO_COURIER_AVAILABLE',
          message: 'No hay domiciliarios disponibles para Cocina de Doña María.',
          restaurantId: demoId('r1'),
        })
        const blocked = await http()
          .post('/v1/checkouts')
          .set(auth('laura'))
          .set('Idempotency-Key', randomUUID())
          .send({ addressId: addressOf.laura, mode: 'SCHEDULED', requestedFor: lunch })
          .expect(422)
        expect((blocked.body as ErrorBody).details?.blockers?.[0].code).toBe('NO_COURIER_AVAILABLE')
      } finally {
        await setAvailable(D1, true)
        await setAvailable(D2, true)
        await http().delete('/v1/cart').set(auth('laura'))
      }
    })
  })

  describe('rechazo de la asignación (D-5)', () => {
    const reject = (who: string, id: string, reason = 'Estoy lejos del restaurante.') =>
      courierPost(who, id, 'reject', { reason })
    const deliveryOf = async (id: string) =>
      (
        await sql<Array<{ courier_id: string | null; assignment_status: string }>>(
          'SELECT courier_id, assignment_status FROM delivery WHERE order_id = $1',
          [id],
        )
      )[0]
    const withAvailable = async (ids: string[], work: () => Promise<void>) => {
      const before = await sql<Array<{ id: string; available: boolean }>>(
        'SELECT id, available FROM courier',
      )
      await sql('UPDATE courier SET available = (id = ANY($1::uuid[]))', [ids])
      try {
        await work()
      } finally {
        for (const row of before) await setAvailable(row.id, row.available)
      }
    }

    it('reasigna al siguiente disponible, excluye a quien ya rechazó y si no hay nadie avisa al admin', async () => {
      await withAvailable([D1, D2], async () => {
        const created = await order()
        const first = created.courierId!
        expect([D1, D2]).toContain(first)
        await reject(tokenOfCourier[first], created.id).expect(204)
        const second = (await deliveryOf(created.id)).courier_id!
        expect([D1, D2].filter((id) => id !== first)).toEqual([second])
        // El que rechazó ya no lo ve; el nuevo sí.
        await courierPost(tokenOfCourier[first], created.id, 'accept').expect(404)

        // El segundo también rechaza: el primero está excluido y no hay otro → sin domiciliario.
        await reject(tokenOfCourier[second], created.id, 'Se me dañó la moto.').expect(204)
        expect(await deliveryOf(created.id)).toEqual({
          courier_id: null,
          assignment_status: 'UNASSIGNED',
        })
        const rejections = (
          await http()
            .get(`/v1/admin/orders/${created.id}/assignment-rejections`)
            .set(auth('admin'))
            .expect(200)
        ).body as Array<{ courier: { id: string }; reason: string; rejectedAt: string }>
        expect(rejections.map((row) => [row.courier.id, row.reason])).toEqual([
          [first, 'Estoy lejos del restaurante.'],
          [second, 'Se me dañó la moto.'],
        ])
        expect(
          await count(
            `SELECT count(*) AS n FROM order_event
             WHERE order_id = $1 AND event_type = 'ASSIGNMENT_REJECTED'`,
            [created.id],
          ),
        ).toBe(2)
        await eventually(async () => {
          expect(
            await count(
              `SELECT count(*) AS n FROM notification n JOIN app_user u ON u.id = n.user_id
               WHERE n.order_id = $1 AND u.role = 'SUPERADMIN'
                 AND n.message LIKE '%no hay otro disponible%'`,
              [created.id],
            ),
          ).toBeGreaterThanOrEqual(1)
        })
        // El cliente y el restaurante no ven los rechazos.
        const customer = JSON.stringify(await customerDetail(created.id))
        expect(customer).not.toContain('ASSIGNMENT_REJECTED')
        expect(customer).not.toContain('moto')
        await http()
          .get(`/v1/admin/orders/${created.id}/assignment-rejections`)
          .set(auth('restaurant'))
          .expect(403)
      })
    })

    it('después de aceptar ya no se rechaza (409); motivo vacío 400; ajeno 404', async () => {
      await withAvailable([D1], async () => {
        const created = await order()
        await reject('courier', created.id, '  ').expect(400)
        await reject('courier2', created.id).expect(404)
        await courierPost('courier', created.id, 'accept').expect(200)
        const late = await reject('courier', created.id).expect(409)
        expect((late.body as { code: string }).code).toBe('ASSIGNMENT_REJECT_NOT_ALLOWED')
        expect(await deliveryOf(created.id)).toEqual({
          courier_id: D1,
          assignment_status: 'ACCEPTED',
        })
      })
    })

    it('dos rechazos simultáneos del mismo domiciliario dejan una sola constancia', async () => {
      await withAvailable([D1, D2], async () => {
        const created = await order()
        const who = tokenOfCourier[created.courierId!]
        const responses = await Promise.all([reject(who, created.id), reject(who, created.id)])
        expect(responses.map((response) => response.status).sort()).toEqual([204, 404])
        expect(
          await count(
            'SELECT count(*) AS n FROM delivery_assignment_rejection WHERE order_id = $1',
            [created.id],
          ),
        ).toBe(1)
      })
    })
  })

  describe('liberar la entrega (D-6)', () => {
    it('al cancelar, la entrega queda sin domiciliario y se emite el evento', async () => {
      const emitted: unknown[] = []
      const events = app.get(EventEmitter2)
      const listener = (event: unknown) => emitted.push(event)
      events.on(DELIVERY_EVENTS.courierUnassigned, listener)
      try {
        const created = await order()
        await http().post(`/v1/orders/${created.id}/cancel`).set(auth('camila')).expect(200)
        const [row] = await sql<Array<{ courier_id: string | null; assignment_status: string }>>(
          'SELECT courier_id, assignment_status FROM delivery WHERE order_id = $1',
          [created.id],
        )
        expect(row).toEqual({ courier_id: null, assignment_status: 'UNASSIGNED' })
        expect(emitted).toEqual([
          expect.objectContaining({
            orderId: created.id,
            courierId: created.courierId,
            reason: 'ORDER_RELEASED',
          }),
        ])
        const types = (await customerDetail(created.id)).history.map((event) => event.type)
        expect(types).toContain('COURIER_UNASSIGNED')
        // Ya no está en la ruta del domiciliario.
        await http()
          .get(`/v1/courier/me/deliveries/${created.id}`)
          .set(auth(created.courier))
          .expect(404)
      } finally {
        events.off(DELIVERY_EVENTS.courierUnassigned, listener)
      }
    })

    it('al rechazar, también', async () => {
      const created = await order()
      await transition(created.id, 'REJECTED')
      const [row] = await sql<Array<{ courier_id: string | null }>>(
        'SELECT courier_id FROM delivery WHERE order_id = $1',
        [created.id],
      )
      expect(row.courier_id).toBeNull()
    })
  })

  describe('asignación por el admin (D-8)', () => {
    it('reasigna y recalcula la comisión; retirar vuelve a la regla por defecto', async () => {
      await sql(`UPDATE courier SET service_commission_pct = 12.00 WHERE id = $1`, [D2])
      try {
        const created = await order()
        const other = created.courierId === D1 ? D2 : D1
        const response = await assign(created.id, other).expect(200)
        const body = response.body as {
          assignmentStatus: string
          courier: { id: string } | null
          deliveryCommissionPct: string
        }
        expect(body.assignmentStatus).toBe('ASSIGNED')
        expect(body.courier?.id).toBe(other)
        expect(body.deliveryCommissionPct).toBe(other === D2 ? '12.00' : '10.00')
        const removed = (await assign(created.id, null).expect(200)).body as typeof body
        expect(removed).toMatchObject({
          assignmentStatus: 'UNASSIGNED',
          courier: null,
          deliveryCommissionPct: '10.00',
        })
        const types = (await customerDetail(created.id)).history.map((event) => event.type)
        expect(types.filter((type) => type.startsWith('COURIER_'))).toEqual([
          'COURIER_ASSIGNED',
          'COURIER_UNASSIGNED',
          'COURIER_ASSIGNED',
          'COURIER_UNASSIGNED',
        ])
      } finally {
        await sql(`UPDATE courier SET service_commission_pct = 10.00 WHERE id = $1`, [D2])
      }
    })

    it('409 con un domiciliario fuera de línea, con novedad abierta o de otra ciudad', async () => {
      const created = await order()
      const target = created.courierId === D1 ? D2 : D1

      await setAvailable(target, false)
      const offline = await assign(created.id, target).expect(409)
      expect((offline.body as ErrorBody).code).toBe('COURIER_UNAVAILABLE')

      const incident = await http()
        .post('/v1/courier/me/incidents')
        .set(auth(tokenOfCourier[target]))
        .send({ type: 'VEHICLE_BREAKDOWN', note: 'Se pinchó la llanta.' })
        .expect(201)
      const busy = await assign(created.id, target).expect(409)
      expect((busy.body as ErrorBody).code).toBe('COURIER_HAS_INCIDENT')
      await http()
        .post(`/v1/courier/me/incidents/${(incident.body as { id: string }).id}/resolve`)
        .set(auth(tokenOfCourier[target]))
        .expect(200)
      await setAvailable(target, true)

      const away = await assign(created.id, D3).expect(409)
      expect((away.body as ErrorBody).code).toBe('COURIER_OTHER_CITY')

      const [row] = await sql<Array<{ courier_id: string }>>(
        'SELECT courier_id FROM delivery WHERE order_id = $1',
        [created.id],
      )
      expect(row.courier_id).toBe(created.courierId)
      await assign(randomUUID(), D1).expect(404)
      await assign(created.id, randomUUID()).expect(404)
      await http()
        .put(`/v1/admin/orders/${created.id}/courier`)
        .set(auth('admin'))
        .send({})
        .expect(400)
      await http()
        .put(`/v1/admin/orders/${created.id}/courier`)
        .set(auth('restaurant'))
        .send({ courierId: D1 })
        .expect(403)
    })

    it('no se cambia el domiciliario de un pedido en camino', async () => {
      const created = await onTheWay()
      const locked = await assign(created.id, null).expect(409)
      expect((locked.body as ErrorBody).code).toBe('ASSIGNMENT_LOCKED')
    })
  })

  describe('entrega no completada (D-4 provisional)', () => {
    it('NO_RECIBIDO no mueve inventario ni finanzas y queda pendiente de revisión', async () => {
      const created = await onTheWay()
      const stockBefore = await count('SELECT stock AS n FROM product WHERE id = $1', [P(1)])
      const response = await courierPost(created.courier, created.id, 'fail', {
        reason: 'NO_RESPONSE',
      }).expect(200)
      expect((response.body as CourierDelivery).status).toBe('NOT_RECEIVED')
      expect(await count('SELECT stock AS n FROM product WHERE id = $1', [P(1)])).toBe(stockBefore)
      const [row] = await sql<
        Array<{
          stock_released_at: Date | null
          finances_posted_at: Date | null
          failure_reason: string
          failure_resolved_at: Date | null
        }>
      >(
        `SELECT o.stock_released_at, o.finances_posted_at, d.failure_reason, d.failure_resolved_at
         FROM customer_order o JOIN delivery d ON d.order_id = o.id WHERE o.id = $1`,
        [created.id],
      )
      expect(row).toEqual({
        stock_released_at: null,
        finances_posted_at: null,
        failure_reason: 'NO_RESPONSE',
        failure_resolved_at: null,
      })
      const again = await courierPost(created.courier, created.id, 'fail', { reason: 'REFUSED' })
      expect(again.status).toBe(409)

      const open = (await http().get('/v1/admin/delivery-failures').set(auth('admin')).expect(200))
        .body as Page<{ orderId: string; pendingReview: boolean; reasonLabel: string }>
      expect(open.items.find((item) => item.orderId === created.id)).toMatchObject({
        pendingReview: true,
        reasonLabel: 'El cliente no responde ni atiende la entrega',
      })
      const resolved = await http()
        .post(`/v1/admin/delivery-failures/${created.id}/resolve`)
        .set(auth('admin'))
        .send({ note: 'Se llamó al cliente; se acordó reprogramar.' })
        .expect(200)
      expect(resolved.body).toMatchObject({ pendingReview: false })
      await http()
        .post(`/v1/admin/delivery-failures/${created.id}/resolve`)
        .set(auth('admin'))
        .send({ note: 'Otra vez' })
        .expect(409)
      expect(await count('SELECT stock AS n FROM product WHERE id = $1', [P(1)])).toBe(stockBefore)
    })
  })

  describe('aislamiento y roles', () => {
    it('la entrega de otro domiciliario es 404 en todas las acciones', async () => {
      const created = await order()
      const stranger = created.courier === 'courier' ? 'courier2' : 'courier'
      await http().get(`/v1/courier/me/deliveries/${created.id}`).set(auth(stranger)).expect(404)
      for (const action of ['accept', 'navigation', 'pickup', 'complete', 'fail']) {
        const body = {
          navigation: { provider: 'WAZE' },
          pickup: { qr: 'x' },
          complete: { qr: 'x' },
          fail: { reason: 'REFUSED' },
        }[action as 'navigation']
        const response = await courierPost(stranger, created.id, action, body ?? {})
        expect(response.status, action).toBe(404)
      }
      const list = (await http().get('/v1/courier/me/deliveries').set(auth(stranger)).expect(200))
        .body as Page<CourierDelivery>
      expect(list.items.map((item) => item.orderId)).not.toContain(created.id)
    })

    it('solo COURIER usa /courier/me; solo SUPERADMIN, /admin', async () => {
      await http().get('/v1/courier/me').set(auth('camila')).expect(403)
      await http().get('/v1/admin/couriers').set(auth('courier')).expect(403)
      await http().get('/v1/courier/me').expect(401)
    })
  })

  describe('disponibilidad, novedades y ubicación', () => {
    it('una novedad desconecta y bloquea conectarse hasta resolverla', async () => {
      const profile = (await http().get('/v1/courier/me').set(auth('courier3')).expect(200))
        .body as { available: boolean; city: { name: string }; openIncident: unknown }
      expect(profile).toMatchObject({
        available: true,
        city: { name: 'Pereira' },
        openIncident: null,
      })

      const incident = (
        await http()
          .post('/v1/courier/me/incidents')
          .set(auth('courier3'))
          .send({ type: 'HEALTH', note: '  Fiebre alta  ' })
          .expect(201)
      ).body as { id: string; note: string; typeLabel: string }
      expect(incident).toMatchObject({ note: 'Fiebre alta', typeLabel: 'Situación de salud' })
      await http()
        .post('/v1/courier/me/incidents')
        .set(auth('courier3'))
        .send({ type: 'OTHER', note: 'Otra novedad' })
        .expect(409)
      const offline = (await http().get('/v1/courier/me').set(auth('courier3')).expect(200))
        .body as { available: boolean; openIncident: { id: string } }
      expect(offline.available).toBe(false)
      expect(offline.openIncident.id).toBe(incident.id)

      const blocked = await http()
        .patch('/v1/courier/me/availability')
        .set(auth('courier3'))
        .send({ available: true })
        .expect(409)
      expect((blocked.body as ErrorBody).code).toBe('COURIER_INCIDENT_OPEN')
      // El admin tampoco puede forzarlo (hallazgo 50).
      await http()
        .patch(`/v1/admin/couriers/${D3}`)
        .set(auth('admin'))
        .send({ available: true })
        .expect(409)
      // Ni con un UPDATE directo: lo impide el trigger.
      await expect(setAvailable(D3, true)).rejects.toThrow(/novedad abierta/)

      await http()
        .post(`/v1/courier/me/incidents/${incident.id}/resolve`)
        .set(auth('courier3'))
        .expect(200)
      await http()
        .post(`/v1/courier/me/incidents/${incident.id}/resolve`)
        .set(auth('courier3'))
        .expect(409)
      const stillOffline = (await http().get('/v1/courier/me').set(auth('courier3'))).body as {
        available: boolean
      }
      expect(stillOffline.available).toBe(false)
      await http()
        .patch('/v1/courier/me/availability')
        .set(auth('courier3'))
        .send({ available: true })
        .expect(200)
      const history = (
        await http().get('/v1/courier/me/incidents').set(auth('courier3')).expect(200)
      ).body as Page<{ id: string; resolvedAt: string | null }>
      expect(history.items[0]).toMatchObject({ id: incident.id, resolvedAt: expect.any(String) })
    })

    it('la ubicación solo se comparte con un pedido en camino y con una hora vigente', async () => {
      const at = new Date().toISOString()
      const position = { latitude: 4.79, longitude: -75.7, at }
      const none = await http()
        .put('/v1/courier/me/location')
        .set(auth('courier3'))
        .send(position)
        .expect(409)
      expect((none.body as ErrorBody).code).toBe('LOCATION_NOT_ALLOWED')
      const stale = await http()
        .put('/v1/courier/me/location')
        .set(auth('courier3'))
        .send({ ...position, at: new Date(Date.now() - 16 * 60_000).toISOString() })
        .expect(422)
      expect((stale.body as ErrorBody).code).toBe('LOCATION_STALE')
      await http()
        .put('/v1/courier/me/location')
        .set(auth('courier3'))
        .send({ ...position, latitude: 91 })
        .expect(400)
      await http().delete('/v1/courier/me/location').set(auth('courier3')).expect(204)
    })

    it('una posición de más de 15 minutos no se muestra al cliente', async () => {
      const created = await onTheWay()
      await http()
        .put('/v1/courier/me/location')
        .set(auth(created.courier))
        .send({ latitude: 4.53, longitude: -75.68, at: new Date().toISOString() })
        .expect(204)
      await http().get(`/v1/orders/${created.id}/courier-location`).set(auth('camila')).expect(200)
      await sql(
        `UPDATE courier SET location_updated_at = now() - interval '16 minutes' WHERE id = $1`,
        [created.courierId],
      )
      const old = await http()
        .get(`/v1/orders/${created.id}/courier-location`)
        .set(auth('camila'))
        .expect(404)
      expect((old.body as ErrorBody).code).toBe('COURIER_LOCATION_UNAVAILABLE')
    })
  })

  describe('administración de empresas y domiciliarios', () => {
    it('crea una empresa y un domiciliario con invitación, sin contraseña de demostración', async () => {
      const company = await http()
        .post('/v1/admin/courier-companies')
        .set(auth('admin'))
        .send({ name: 'Domicilios Quindío', taxId: '900111222-3' })
        .expect(201)
      const companyId = (company.body as { id: string }).id
      const duplicate = await http()
        .post('/v1/admin/courier-companies')
        .set(auth('admin'))
        .send({ name: 'Domicilios Quindío' })
        .expect(409)
      expect((duplicate.body as ErrorBody).code).toBe('COURIER_COMPANY_NAME_TAKEN')

      const missingPhone = await http()
        .post('/v1/admin/couriers')
        .set(auth('admin'))
        .send({ email: 'nuevo.moto@corrientazo.demo', fullName: 'Nuevo Moto', cityId: ARMENIA })
        .expect(400)
      expect((missingPhone.body as ErrorBody).code).toBe('VALIDATION_ERROR')

      const invitations = testApp.mail.invitations.length
      const created = await http()
        .post('/v1/admin/couriers')
        .set(auth('admin'))
        .send({
          email: 'nuevo.moto@corrientazo.demo',
          fullName: 'Nuevo Moto',
          phone: '3109998877',
          cityId: ARMENIA,
          companyId,
          vehicleType: 'MOTORCYCLE',
          vehiclePlate: 'ABC12D',
        })
        .expect(201)
      expect(created.body).toMatchObject({
        user: { name: 'Nuevo Moto', email: 'nuevo.moto@corrientazo.demo', active: true },
        phone: '3109998877',
        company: { id: companyId, name: 'Domicilios Quindío' },
        available: false,
        serviceCommissionPct: '10.00',
        assignable: false,
      })
      expect(testApp.mail.invitations.length).toBe(invitations + 1)
      await http()
        .post('/v1/auth/login')
        .send({ email: 'nuevo.moto@corrientazo.demo', password: DEMO_PASSWORD })
        .expect(401)

      const list = (
        await http()
          .get('/v1/admin/couriers')
          .query({ cityId: ARMENIA })
          .set(auth('admin'))
          .expect(200)
      ).body as Page<{ id: string; city: { id: string } }>
      expect(list.items.every((item) => item.city.id === ARMENIA)).toBe(true)
      expect(list.items.map((item) => item.id)).toContain((created.body as { id: string }).id)
      const companies = (
        await http().get('/v1/admin/courier-companies').set(auth('admin')).expect(200)
      ).body as Page<{ name: string; courierCount: number }>
      expect(companies.items.find((item) => item.name === 'Domicilios Quindío')?.courierCount).toBe(
        1,
      )
    })
  })

  it('el detalle trae el destino copiado: con coordenadas al cliente y sin ellas al restaurante', async () => {
    const created = await order('laura')
    const text = {
      label: 'Casa',
      addressLine: 'Calle 20 #14-10',
      sector: 'Centro',
      reference: '',
    }
    const customer = (await customerDetail(created.id, 'laura')) as unknown as {
      destination: Record<string, unknown>
    }
    // Sin detalle de vivienda: los campos opcionales van en null (bloque B).
    expect(customer.destination).toEqual({
      ...text,
      housingType: null,
      complexName: null,
      tower: null,
      apartment: null,
      gateInstructions: null,
      latitude: '4.538900',
      longitude: '-75.672500',
    })
    const restaurant = (await restaurantDetail(created.id)) as unknown as {
      destination: Record<string, unknown>
    }
    expect(restaurant.destination).toEqual(text)
    // Editar la dirección después no cambia el destino del pedido.
    await http()
      .patch(`/v1/me/addresses/${addressOf.laura}`)
      .set(auth('laura'))
      .send({ addressLine: 'Carrera 9 #1-1' })
      .expect(200)
    const again = (await customerDetail(created.id, 'laura')) as unknown as {
      destination: { addressLine: string }
    }
    expect(again.destination.addressLine).toBe('Calle 20 #14-10')
    await http()
      .patch(`/v1/me/addresses/${addressOf.laura}`)
      .set(auth('laura'))
      .send({ addressLine: 'Calle 20 #14-10' })
      .expect(200)
  })
})
