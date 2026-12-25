import { randomUUID } from 'node:crypto'
import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { createTestApp, type TestApp, tokenFromLink } from './support/test-app.js'

const ARMENIA = '4779d7bf-e0d4-50c4-ab81-2ac52d96496c'
const P = (n: number) => demoId(`p${n}`)
const R1 = demoId('r1')
const R2 = demoId('r2')
const D1 = demoId('d1')
const D2 = demoId('d2')
const DAY = 86_400_000

interface ErrorBody {
  code: string
  message: string
  details?: { reason?: string }
}
interface Beneficiary {
  beneficiary: string
  providerId: string | null
  gross: string
  commissionPct: string
  commission: string
  net: string
  state: string
  blockedReason: string | null
  payout: {
    beneficiaryLabel: string
    destinationMasked: string
    amount: string
    commissionPct: string
    commissionAmount: string
    wompiReference: string | null
    paidAt: string | null
  } | null
}
interface Settlement {
  orderId: string
  orderNumber: string
  deliveryReviewedAt: string | null
  collectionApproved: boolean
  platformNet: string
  restaurant: Beneficiary
  courier: Beneficiary
}
interface Finance {
  summary: {
    verifiedDeliveries: number
    gross: string
    commission: string
    net: string
    pendingNet: string
    paidNet: string
  }
  items: Array<{ orderId: string; payoutStatus: string; net: string; commissionPct: string }>
  total: number
}
interface Page<T> {
  items: T[]
  total: number
}

const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

describe('Finanzas, liquidaciones y administración (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}
  const refreshTokens: Record<string, string> = {}
  const lunch = bogotaAt(2, '12:30')

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const count = async (query: string, params: unknown[] = []) =>
    Number((await sql<Array<{ n: string }>>(query, params))[0].n)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })
  const courierToken: Record<string, string> = { [D1]: 'courier', [D2]: 'courier2' }

  async function login(email: string, password = DEMO_PASSWORD) {
    const response = await http().post('/v1/auth/login').send({ email, password }).expect(200)
    return response.body as { accessToken: string; refreshToken: string }
  }

  /** Pedido de Camila en r1 (o r2), pagado, asignado a `courierId`. */
  const paidOrder = async (product = 1, courierId = D1) => {
    await sql('UPDATE courier SET available = (id = $1)', [courierId])
    await http()
      .post('/v1/cart/items')
      .set(auth('camila'))
      .send({ type: 'PRODUCT', productId: P(product) })
      .expect(201)
    const response = await http()
      .post('/v1/checkouts')
      .set(auth('camila'))
      .set('Idempotency-Key', randomUUID())
      .send({ addressId: demoId('a1'), mode: 'SCHEDULED', requestedFor: lunch })
      .expect(201)
    const body = response.body as { id: string; orders: Array<{ id: string }> }
    await http()
      .post(`/v1/admin/checkouts/${body.id}/collection`)
      .set(auth('admin'))
      .send({ reference: `RECAUDO-${randomUUID()}` })
      .expect(200)
    return { id: body.orders[0].id, checkoutId: body.id, courier: courierToken[courierId] }
  }
  const restaurantToken = (product: number) => (product === 5 ? 'restaurant2' : 'restaurant')
  const courierPost = (who: string, id: string, action: string, body: object = {}) =>
    http().post(`/v1/courier/me/deliveries/${id}/${action}`).set(auth(who)).send(body)
  const toOnTheWay = async (id: string, courier: string, product = 1) => {
    await courierPost(courier, id, 'accept').expect(200)
    for (const to of ['CONFIRMED', 'PREPARING', 'READY']) {
      await http()
        .post(`/v1/restaurant/me/orders/${id}/transitions`)
        .set(auth(restaurantToken(product)))
        .send({ to })
        .expect(200)
    }
    const detail = await http()
      .get(`/v1/restaurant/me/orders/${id}`)
      .set(auth(restaurantToken(product)))
      .expect(200)
    const pickupQr = (detail.body as { delivery: { pickupQr: string } }).delivery.pickupQr
    await courierPost(courier, id, 'pickup', { qr: pickupQr }).expect(200)
  }
  /** Pedido entregado con los dos QR (finanzas consolidadas). */
  const deliveredOrder = async (product = 1, courierId = D1) => {
    const created = await paidOrder(product, courierId)
    await toOnTheWay(created.id, created.courier, product)
    const customer = await http().get(`/v1/orders/${created.id}`).set(auth('camila')).expect(200)
    const qr = (customer.body as { delivery: { deliveryQr: string } }).delivery.deliveryQr
    await courierPost(created.courier, created.id, 'complete', { qr }).expect(200)
    return created
  }

  const review = (id: string, who = 'admin') =>
    http().post(`/v1/admin/orders/${id}/delivery-review`).set(auth(who)).send({})
  const authorize = (id: string, beneficiary: string) =>
    http()
      .post(`/v1/admin/orders/${id}/payouts/${beneficiary}/authorize`)
      .set(auth('admin'))
      .send({})
  const pay = (id: string, beneficiary: string, wompiReference: string) =>
    http()
      .post(`/v1/admin/orders/${id}/payouts/${beneficiary}/paid`)
      .set(auth('admin'))
      .send({ wompiReference })
  const settlement = async (id: string) =>
    (await http().get(`/v1/admin/orders/${id}/payouts`).set(auth('admin')).expect(200))
      .body as Settlement
  const finance = async (who: string) =>
    (
      await http()
        .get(`/v1/${who.startsWith('courier') ? 'courier' : 'restaurant'}/me/finance`)
        .set(auth(who))
        .expect(200)
    ).body as Finance
  const reviewed = async (product = 1, courierId = D1) => {
    const created = await deliveredOrder(product, courierId)
    await review(created.id).expect(200)
    return created
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    app = testApp.app
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    const users = {
      camila: 'cliente@corrientazo.demo',
      restaurant: 'restaurante@corrientazo.demo',
      restaurant2: 'restaurante2@corrientazo.demo',
      courier: 'domiciliario@corrientazo.demo',
      courier2: 'domiciliario2@corrientazo.demo',
      admin: 'admin@corrientazo.demo',
    }
    for (const [who, email] of Object.entries(users)) {
      const session = await login(email)
      tokens[who] = session.accessToken
      refreshTokens[who] = session.refreshToken
    }
  })

  beforeEach(async () => {
    await sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [[P(1), P(5)]])
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('autorización', () => {
    it('solo SUPERADMIN entra a /admin/*', async () => {
      const routes = [
        '/v1/admin/metrics',
        '/v1/admin/payouts',
        '/v1/admin/orders',
        '/v1/admin/restaurants',
        '/v1/admin/users',
        '/v1/admin/commission-rules',
        '/v1/admin/delivery-fee-tiers',
        '/v1/admin/platform-promotions',
      ]
      for (const route of routes) {
        await http().get(route).expect(401)
        for (const who of ['camila', 'restaurant', 'courier']) {
          const response = await http().get(route).set(auth(who)).expect(403)
          expect((response.body as ErrorBody).code).toBe('FORBIDDEN')
        }
        await http().get(route).set(auth('admin')).expect(200)
      }
      await http()
        .post('/v1/admin/users/superadmins')
        .set(auth('restaurant'))
        .send({ email: 'otro.admin@corrientazo.demo', fullName: 'Otro Admin' })
        .expect(403)
    })

    it('las finanzas son de cada proveedor: el rol equivocado es 403', async () => {
      await http().get('/v1/restaurant/me/finance').set(auth('courier')).expect(403)
      await http().get('/v1/courier/me/finance').set(auth('restaurant')).expect(403)
    })
  })

  describe('liquidaciones', () => {
    it('flujo completo: entrega → corroboración → autorización → pago, restaurante y domiciliario', async () => {
      const before = { restaurant: await finance('restaurant'), courier: await finance('courier') }
      const order = await deliveredOrder()

      // Entregado pero sin corroborar: bloqueado con el mensaje del frontend.
      let state = await settlement(order.id)
      expect(state.restaurant).toMatchObject({
        state: 'BLOCKED',
        blockedReason: 'DELIVERY_NOT_REVIEWED',
      })
      const early = await authorize(order.id, 'restaurant').expect(409)
      expect(early.body).toMatchObject({
        code: 'PAYOUT_NOT_READY',
        message: 'Superadministración debe corroborar la entrega.',
        details: { reason: 'DELIVERY_NOT_REVIEWED' },
      })

      const reviewedBody = (await review(order.id).expect(200)).body as Settlement
      expect(reviewedBody.deliveryReviewedAt).not.toBeNull()
      expect(reviewedBody.collectionApproved).toBe(true)
      expect(reviewedBody.restaurant.state).toBe('READY')
      expect(reviewedBody.courier.state).toBe('READY')
      expect(((await review(order.id).expect(409)).body as ErrorBody).code).toBe(
        'DELIVERY_ALREADY_REVIEWED',
      )

      // Finanzas antes de pagar: el neto del pedido está pendiente.
      const pending = await finance('restaurant')
      expect(pending.summary.verifiedDeliveries).toBe(
        before.restaurant.summary.verifiedDeliveries + 1,
      )
      expect(
        BigInt(pending.summary.pendingNet) - BigInt(before.restaurant.summary.pendingNet),
      ).toBe(BigInt(reviewedBody.restaurant.net))
      expect(pending.summary.paidNet).toBe(before.restaurant.summary.paidNet)
      expect(pending.items.find((item) => item.orderId === order.id)?.payoutStatus).toBe('PENDING')

      // Restaurante: autorizar (copia cuenta, monto y comisión) y registrar el pago.
      state = (await authorize(order.id, 'restaurant').expect(201)).body as Settlement
      expect(state.restaurant.state).toBe('AUTHORIZED')
      expect(state.restaurant.payout).toMatchObject({
        beneficiaryLabel: 'Doña María · DEMO',
        destinationMasked: 'Cuenta demo ••••1234',
        amount: state.restaurant.net,
        commissionPct: state.restaurant.commissionPct,
        commissionAmount: state.restaurant.commission,
        wompiReference: null,
      })
      expect(BigInt(state.restaurant.gross) - BigInt(state.restaurant.commission)).toBe(
        BigInt(state.restaurant.net),
      )
      expect(((await authorize(order.id, 'restaurant').expect(409)).body as ErrorBody).code).toBe(
        'PAYOUT_ALREADY_AUTHORIZED',
      )
      const reference = `WOMPI-PAGO-${randomUUID()}`
      state = (await pay(order.id, 'restaurant', `  ${reference}  `).expect(200)).body as Settlement
      expect(state.restaurant).toMatchObject({ state: 'PAID' })
      expect(state.restaurant.payout).toMatchObject({ wompiReference: reference })
      expect(
        ((await pay(order.id, 'restaurant', 'OTRA-REF-1').expect(409)).body as ErrorBody).code,
      ).toBe('PAYOUT_ALREADY_PAID')

      // Domiciliario: la misma referencia (en minúsculas) ya está usada.
      const notYet = await pay(order.id, 'courier', 'REF-DOMI-1').expect(409)
      expect((notYet.body as ErrorBody).code).toBe('PAYOUT_NOT_AUTHORIZED')
      state = (await authorize(order.id, 'courier').expect(201)).body as Settlement
      expect(state.courier.payout).toMatchObject({
        beneficiaryLabel: 'Juan David · DEMO',
        destinationMasked: 'Cuenta demo ••••5678',
        amount: state.courier.net,
      })
      const repeated = await pay(order.id, 'courier', reference.toLowerCase()).expect(409)
      expect(repeated.body).toMatchObject({
        code: 'PAYOUT_REFERENCE_TAKEN',
        message: 'Ingresa una referencia de pago Wompi válida y no utilizada.',
      })
      await pay(order.id, 'courier', `WOMPI-DOMI-${randomUUID()}`).expect(200)
      expect((await settlement(order.id)).courier.state).toBe('PAID')

      // Finanzas después del pago.
      const paid = await finance('restaurant')
      expect(BigInt(paid.summary.paidNet) - BigInt(before.restaurant.summary.paidNet)).toBe(
        BigInt(state.restaurant.net),
      )
      expect(paid.summary.pendingNet).toBe(before.restaurant.summary.pendingNet)
      expect(paid.items.find((item) => item.orderId === order.id)?.payoutStatus).toBe('PAID')
      const courier = await finance('courier')
      expect(BigInt(courier.summary.gross) - BigInt(before.courier.summary.gross)).toBe(
        BigInt(state.courier.gross),
      )
      expect(BigInt(courier.summary.paidNet) - BigInt(before.courier.summary.paidNet)).toBe(
        BigInt(state.courier.net),
      )

      // Eventos del pedido: solo el admin ve los de pago a proveedores.
      const events = await sql<Array<{ event_type: string }>>(
        `SELECT event_type FROM order_event WHERE order_id = $1
           AND event_type IN ('DELIVERY_REVIEWED', 'PAYOUT_AUTHORIZED', 'PAYOUT_PAID')
         ORDER BY id`,
        [order.id],
      )
      expect(events.map((row) => row.event_type)).toEqual([
        'DELIVERY_REVIEWED',
        'PAYOUT_AUTHORIZED',
        'PAYOUT_PAID',
        'PAYOUT_AUTHORIZED',
        'PAYOUT_PAID',
      ])
      const customer = await http().get(`/v1/orders/${order.id}`).set(auth('camila')).expect(200)
      const restaurant = await http()
        .get(`/v1/restaurant/me/orders/${order.id}`)
        .set(auth('restaurant'))
        .expect(200)
      for (const body of [customer.body, restaurant.body] as Array<{
        history: Array<{ type: string }>
      }>) {
        const types = body.history.map((event) => event.type)
        expect(types).toContain('DELIVERY_REVIEWED')
        expect(types).not.toContain('PAYOUT_AUTHORIZED')
        expect(types).not.toContain('PAYOUT_PAID')
      }

      const paidList = (
        await http().get('/v1/admin/payouts?status=PAID').set(auth('admin')).expect(200)
      ).body as Page<Settlement>
      expect(paidList.items.map((item) => item.orderId)).toContain(order.id)
      const pendingList = (
        await http()
          .get('/v1/admin/payouts?status=PENDING&limit=100')
          .set(auth('admin'))
          .expect(200)
      ).body as Page<Settlement>
      expect(pendingList.items.map((item) => item.orderId)).not.toContain(order.id)
      await http().get('/v1/admin/payouts?status=OTRO').set(auth('admin')).expect(400)
    })

    it('dos autorizaciones simultáneas crean una sola liquidación; dos pagos, un solo registro', async () => {
      const order = await reviewed()
      const results = await Promise.all([
        authorize(order.id, 'restaurant'),
        authorize(order.id, 'restaurant'),
      ])
      expect(results.map((response) => response.status).sort()).toEqual([201, 409])
      const conflict = results.find((response) => response.status === 409)!
      expect((conflict.body as ErrorBody).code).toBe('PAYOUT_ALREADY_AUTHORIZED')
      expect(
        await count(
          `SELECT count(*) AS n FROM provider_payout WHERE order_id = $1 AND beneficiary_type = 'RESTAURANT'`,
          [order.id],
        ),
      ).toBe(1)

      const payments = await Promise.all([
        pay(order.id, 'restaurant', `SIM-A-${randomUUID()}`),
        pay(order.id, 'restaurant', `SIM-B-${randomUUID()}`),
      ])
      expect(payments.map((response) => response.status).sort()).toEqual([200, 409])
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event WHERE order_id = $1 AND event_type = 'PAYOUT_PAID'`,
          [order.id],
        ),
      ).toBe(1)
    })

    it('sin cuenta vinculada o con un neto de cero no se autoriza', async () => {
      // r2 y d2 no tienen cuenta en el seed.
      const order = await reviewed(5, D2)
      const response = await authorize(order.id, 'restaurant').expect(409)
      expect(response.body).toMatchObject({
        code: 'PAYOUT_NOT_READY',
        message: 'Vincula el beneficiario y su cuenta en el perfil del proveedor.',
        details: { reason: 'PAYOUT_ACCOUNT_MISSING' },
      })
      expect((await authorize(order.id, 'courier').expect(409)).body).toMatchObject({
        details: { reason: 'PAYOUT_ACCOUNT_MISSING' },
      })
    })

    it('un pedido NO_RECIBIDO o con un reembolso no se liquida (D-4, conservador)', async () => {
      const failed = await paidOrder()
      await toOnTheWay(failed.id, failed.courier)
      await courierPost(failed.courier, failed.id, 'fail', {
        reason: 'NO_RESPONSE',
      }).expect(200)
      expect((await review(failed.id).expect(409)).body).toMatchObject({
        code: 'DELIVERY_NOT_REVIEWABLE',
      })
      expect((await authorize(failed.id, 'restaurant').expect(409)).body).toMatchObject({
        code: 'PAYOUT_NOT_READY',
        details: { reason: 'DELIVERY_NOT_VERIFIED' },
      })
      const list = (await http().get('/v1/admin/payouts?limit=100').set(auth('admin')).expect(200))
        .body as Page<Settlement>
      expect(list.items.map((item) => item.orderId)).not.toContain(failed.id)

      const refunded = await reviewed()
      await sql(
        `INSERT INTO payment_transaction (checkout_id, order_id, transaction_type, gateway,
           idempotency_key, amount, currency)
         SELECT checkout_id, id, 'REFUND', 'WOMPI', gen_random_uuid(), total_amount, 'COP'
         FROM customer_order WHERE id = $1`,
        [refunded.id],
      )
      for (const beneficiary of ['restaurant', 'courier']) {
        expect((await authorize(refunded.id, beneficiary).expect(409)).body).toMatchObject({
          details: { reason: 'REFUND_INVOLVED' },
        })
      }
      expect((await settlement(refunded.id)).restaurant).toMatchObject({
        state: 'BLOCKED',
        blockedReason: 'REFUND_INVOLVED',
      })
    })

    it('rutas inválidas: pedido inexistente 404 y beneficiario desconocido 400', async () => {
      await http()
        .post(`/v1/admin/orders/${randomUUID()}/delivery-review`)
        .set(auth('admin'))
        .expect(404)
      await http().post('/v1/admin/orders/no-uuid/delivery-review').set(auth('admin')).expect(404)
      const order = await reviewed()
      await authorize(order.id, 'platform').expect(400)
      const short = await pay(order.id, 'restaurant', 'ab').expect(400)
      expect((short.body as ErrorBody).code).toBe('VALIDATION_ERROR')
    })
  })

  describe('cuentas vinculadas', () => {
    it('cambiar la cuenta desactiva la anterior; lo ya autorizado conserva su copia', async () => {
      const order = await reviewed(5, D2)
      const put = (body: object) =>
        http().put(`/v1/admin/restaurants/${R2}/payout-account`).set(auth('admin')).send(body)
      await http().get(`/v1/admin/restaurants/${R2}/payout-account`).set(auth('admin')).expect(404)

      for (const destinationMasked of [
        'Bancolombia 12345678901',
        '12345678901*',
        'Banco ••••12345',
      ]) {
        const response = await put({ beneficiaryLabel: 'Fogón · Wompi', destinationMasked }).expect(
          400,
        )
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      }
      await put({ beneficiaryLabel: 'Fogón · Wompi' }).expect(400)
      const first = (
        await put({
          beneficiaryLabel: 'Fogón · Wompi',
          destinationMasked: 'Bancolombia ••••1111',
        }).expect(200)
      ).body as { id: string; active: boolean }
      expect(first.active).toBe(true)

      const authorized = (await authorize(order.id, 'restaurant').expect(201)).body as Settlement
      expect(authorized.restaurant.payout?.destinationMasked).toBe('Bancolombia ••••1111')

      const second = (
        await put({
          beneficiaryLabel: 'Fogón SAS · Wompi',
          destinationMasked: 'Davivienda ****2222',
        }).expect(200)
      ).body as { id: string }
      const accounts = await sql<Array<{ id: string; active: boolean }>>(
        'SELECT id, active FROM payout_account WHERE restaurant_id = $1 ORDER BY created_at',
        [R2],
      )
      expect(accounts).toEqual([
        { id: first.id, active: false },
        { id: second.id, active: true },
      ])
      expect((await settlement(order.id)).restaurant.payout).toMatchObject({
        beneficiaryLabel: 'Fogón · Wompi',
        destinationMasked: 'Bancolombia ••••1111',
      })
      const current = await http()
        .get(`/v1/admin/restaurants/${R2}/payout-account`)
        .set(auth('admin'))
        .expect(200)
      expect(current.body).toMatchObject({
        id: second.id,
        destinationMasked: 'Davivienda ****2222',
      })

      await http()
        .put(`/v1/admin/couriers/${D2}/payout-account`)
        .set(auth('admin'))
        .send({ beneficiaryLabel: 'Domi 2', destinationMasked: 'Nequi ••••3333' })
        .expect(200)
      await http()
        .put(`/v1/admin/couriers/${randomUUID()}/payout-account`)
        .set(auth('admin'))
        .send({ beneficiaryLabel: 'X', destinationMasked: '••••1' })
        .expect(404)
    })
  })

  describe('proveedores', () => {
    it('el admin crea un restaurante: invitación, servicios inactivos, comisión vigente y coordenadas propias', async () => {
      const body = {
        name: 'Sazón Montañero',
        email: 'sazon.montanero@corrientazo.demo',
        ownerName: 'Rosa Gómez',
        cityId: ARMENIA,
        publicSector: 'Centro',
        operationalAddress: 'Cra. 14 #20-10',
        latitude: 4.5411,
        longitude: -75.6702,
      }
      const missing = await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send({ ...body, latitude: undefined })
        .expect(400)
      expect((missing.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send({ ...body, cityId: randomUUID() })
        .expect(422)

      const invitations = testApp.mail.invitations.length
      const created = await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send(body)
        .expect(201)
      const restaurant = created.body as {
        id: string
        slug: string
        active: boolean
        latitude: string
        longitude: string
        serviceCommissionPct: string
        owner: { email: string; name: string }
        payoutAccount: unknown
      }
      expect(restaurant).toMatchObject({
        slug: 'sazon-montanero',
        active: true,
        latitude: '4.541100',
        longitude: '-75.670200',
        owner: { email: body.email, name: 'Rosa Gómez' },
        payoutAccount: null,
      })
      const [rule] = await sql<Array<{ pct: string }>>(
        `SELECT food_commission_pct::text AS pct FROM v_current_commission_rule WHERE city_id = $1`,
        [ARMENIA],
      )
      expect(restaurant.serviceCommissionPct).toBe(rule.pct)

      expect(testApp.mail.invitations.length).toBe(invitations + 1)
      const mail = testApp.mail.invitations.at(-1)!
      expect(mail).toMatchObject({ to: body.email, role: 'RESTAURANT' })
      await http()
        .post('/v1/auth/login')
        .send({ email: body.email, password: DEMO_PASSWORD })
        .expect(401)
      await http()
        .post('/v1/auth/password/reset')
        .send({ token: tokenFromLink(mail.link), password: 'ClaveNueva123' })
        .expect(204)
      const session = await login(body.email, 'ClaveNueva123')
      const services = await http()
        .get('/v1/restaurant/me/services')
        .set({ Authorization: `Bearer ${session.accessToken}` })
        .expect(200)
      const list = (services.body as { services: Array<{ mealService: string; active: boolean }> })
        .services
      expect(list.map((service) => [service.mealService, service.active])).toEqual([
        ['BREAKFAST', false],
        ['LUNCH', false],
        ['DINNER', false],
      ])

      const duplicate = await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send({ ...body, email: 'otro.sazon@corrientazo.demo' })
        .expect(201)
      expect((duplicate.body as { slug: string }).slug).toMatch(/^sazon-montanero-[0-9a-f]{6}$/)
      const taken = await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send(body)
        .expect(409)
      expect((taken.body as ErrorBody).code).toBe('EMAIL_TAKEN')
    })

    it('suspender un restaurante lo cierra; la comisión nueva aplica solo a pedidos futuros', async () => {
      const old = await paidOrder()
      const [before] = await sql<Array<{ pct: string }>>(
        'SELECT food_commission_pct::text AS pct FROM customer_order WHERE id = $1',
        [old.id],
      )
      const patched = await http()
        .patch(`/v1/admin/restaurants/${R1}`)
        .set(auth('admin'))
        .send({ serviceCommissionPct: 18.5 })
        .expect(200)
      expect((patched.body as { serviceCommissionPct: string }).serviceCommissionPct).toBe('18.50')
      await http()
        .patch(`/v1/admin/restaurants/${R1}`)
        .set(auth('admin'))
        .send({ serviceCommissionPct: 101 })
        .expect(400)
      const fresh = await paidOrder()
      const rows = await sql<Array<{ id: string; pct: string }>>(
        'SELECT id, food_commission_pct::text AS pct FROM customer_order WHERE id = ANY($1::uuid[])',
        [[old.id, fresh.id]],
      )
      expect(Object.fromEntries(rows.map((row) => [row.id, row.pct]))).toEqual({
        [old.id]: before.pct,
        [fresh.id]: '18.50',
      })

      const courier = await http()
        .patch(`/v1/admin/couriers/${D2}`)
        .set(auth('admin'))
        .send({ serviceCommissionPct: 12 })
        .expect(200)
      expect((courier.body as { serviceCommissionPct: string }).serviceCommissionPct).toBe('12.00')

      await http()
        .patch(`/v1/admin/restaurants/${R1}`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(200)
      const page = await http().get('/v1/restaurants/cocina-dona-maria').expect(200)
      expect((page.body as { active: boolean }).active).toBe(false)
      await http()
        .patch(`/v1/admin/restaurants/${R1}`)
        .set(auth('admin'))
        .send({ active: true, serviceCommissionPct: Number(before.pct) })
        .expect(200)
    })
  })

  describe('usuarios', () => {
    it('suspender corta el acceso en la siguiente petición y revoca las sesiones', async () => {
      const session = await login('mariana@corrientazo.demo')
      const user = await http()
        .get('/v1/me')
        .set({ Authorization: `Bearer ${session.accessToken}` })
        .expect(200)
      const id = (user.body as { id: string }).id

      const suspended = await http()
        .patch(`/v1/admin/users/${id}/status`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(200)
      expect((suspended.body as { active: boolean }).active).toBe(false)
      // El contrato de la Fase 1: una cuenta inactiva recibe 403 ACCOUNT_INACTIVE.
      const blocked = await http()
        .get('/v1/me')
        .set({ Authorization: `Bearer ${session.accessToken}` })
        .expect(403)
      expect((blocked.body as ErrorBody).code).toBe('ACCOUNT_INACTIVE')
      await http().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401)
      expect(
        await count(
          'SELECT count(*) AS n FROM auth_refresh_token WHERE user_id = $1 AND revoked_at IS NULL',
          [id],
        ),
      ).toBe(0)

      await http()
        .patch(`/v1/admin/users/${id}/status`)
        .set(auth('admin'))
        .send({ active: true })
        .expect(200)
      await login('mariana@corrientazo.demo')
      await http()
        .patch(`/v1/admin/users/${randomUUID()}/status`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(404)
    })

    it('un superadministrador invita a otro; nadie se suspende a sí mismo ni deja la plataforma sin superadmin', async () => {
      const self = (await http().get('/v1/me').set(auth('admin')).expect(200)).body as {
        id: string
      }
      const own = await http()
        .patch(`/v1/admin/users/${self.id}/status`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(409)
      expect((own.body as ErrorBody).code).toBe('CANNOT_SUSPEND_SELF')

      const invited = await http()
        .post('/v1/admin/users/superadmins')
        .set(auth('admin'))
        .send({ email: 'segundo.admin@corrientazo.demo', fullName: 'Segundo Admin' })
        .expect(201)
      const second = invited.body as { id: string; role: string }
      expect(second.role).toBe('SUPERADMIN')
      const mail = testApp.mail.invitations.at(-1)!
      expect(mail).toMatchObject({ to: 'segundo.admin@corrientazo.demo', role: 'SUPERADMIN' })
      await http()
        .post('/v1/auth/password/reset')
        .send({ token: tokenFromLink(mail.link), password: 'ClaveAdmin123' })
        .expect(204)
      tokens.admin2 = (await login('segundo.admin@corrientazo.demo', 'ClaveAdmin123')).accessToken

      // Se suspenden mutuamente a la vez: uno de los dos queda activo.
      const results = await Promise.all([
        http()
          .patch(`/v1/admin/users/${second.id}/status`)
          .set(auth('admin'))
          .send({ active: false }),
        http()
          .patch(`/v1/admin/users/${self.id}/status`)
          .set(auth('admin2'))
          .send({ active: false }),
      ])
      const statuses = results.map((response) => response.status).sort()
      expect(statuses[0]).toBe(200)
      expect([403, 409]).toContain(statuses[1])
      const loser = results.find((response) => response.status !== 200)!
      expect(['LAST_SUPERADMIN', 'ACCOUNT_INACTIVE']).toContain((loser.body as ErrorBody).code)
      expect(
        await count(`SELECT count(*) AS n FROM app_user WHERE role = 'SUPERADMIN' AND active`),
      ).toBe(1)
      // Se restablece al admin del seed si fue él el suspendido.
      await sql(`UPDATE app_user SET active = true WHERE id = $1`, [self.id])
      tokens.admin = (await login('admin@corrientazo.demo')).accessToken
      await sql(`UPDATE app_user SET active = false WHERE id = $1`, [second.id])
    })

    it('lista usuarios por rol y texto', async () => {
      const page = (
        await http().get('/v1/admin/users?role=COURIER&q=juan').set(auth('admin')).expect(200)
      ).body as Page<{ email: string; role: string }>
      expect(page.items.map((user) => user.email)).toContain('domiciliario@corrientazo.demo')
      expect(page.items.every((user) => user.role === 'COURIER')).toBe(true)
      await http().get('/v1/admin/users?role=OTRO').set(auth('admin')).expect(400)
    })
  })

  describe('administración de pedidos y métricas', () => {
    it('filtra por restaurante y estado, y las métricas cuadran con los pedidos', async () => {
      const order = await deliveredOrder()
      const page = (
        await http()
          .get(`/v1/admin/orders?restaurantId=${R1}&status=DELIVERED&limit=100`)
          .set(auth('admin'))
          .expect(200)
      ).body as Page<{
        id: string
        status: string
        restaurant: { id: string }
        customer: { name: string }
        courier: { id: string } | null
        restaurantNet: string
      }>
      expect(
        page.items.every((item) => item.status === 'DELIVERED' && item.restaurant.id === R1),
      ).toBe(true)
      const found = page.items.find((item) => item.id === order.id)!
      expect(found.courier?.id).toBe(D1)
      expect(found.customer.name).toBeTruthy()
      const active = (
        await http().get('/v1/admin/orders?status=ACTIVE&limit=100').set(auth('admin')).expect(200)
      ).body as Page<{ status: string }>
      expect(
        active.items.every(
          (item) => !['DELIVERED', 'NOT_RECEIVED', 'CANCELLED', 'REJECTED'].includes(item.status),
        ),
      ).toBe(true)
      await http().get('/v1/admin/orders?status=OTRO').set(auth('admin')).expect(400)

      const metrics = (
        await http().get(`/v1/admin/metrics?restaurantId=${R1}`).set(auth('admin')).expect(200)
      ).body as {
        delivered: number
        platformRevenue: string
        commission: string
        platformDiscount: string
        activeRestaurants: number
      }
      const [expected] = await sql<Array<{ delivered: number; revenue: string }>>(
        `SELECT count(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
           coalesce(sum(food_commission_amount + delivery_commission_amount - food_discount_amount
             - delivery_discount_amount) FILTER (WHERE finances_posted_at IS NOT NULL), 0)::text AS revenue
         FROM customer_order WHERE restaurant_id = $1`,
        [R1],
      )
      expect(metrics.delivered).toBe(expected.delivered)
      expect(metrics.platformRevenue).toBe(expected.revenue)
      expect(BigInt(metrics.commission) - BigInt(metrics.platformDiscount)).toBe(
        BigInt(metrics.platformRevenue),
      )
      expect(metrics.activeRestaurants).toBe(
        await count('SELECT count(*) AS n FROM restaurant WHERE active'),
      )
      await http().get('/v1/admin/metrics?restaurantId=no-uuid').set(auth('admin')).expect(400)
    })
  })

  // Al final: cambian la configuración que usan los pedidos de las pruebas anteriores.
  describe('configuración', () => {
    it('una comisión por defecto nueva no altera los pedidos ni los proveedores existentes', async () => {
      const order = await paidOrder()
      const [before] = await sql<Array<{ food: string; delivery: string }>>(
        `SELECT food_commission_pct::text AS food, delivery_commission_pct::text AS delivery
         FROM customer_order WHERE id = $1`,
        [order.id],
      )
      const restaurantPct = await sql<Array<{ pct: string }>>(
        'SELECT service_commission_pct::text AS pct FROM restaurant WHERE id = $1',
        [R1],
      )
      await http()
        .post('/v1/admin/commission-rules')
        .set(auth('admin'))
        .send({ foodCommissionPct: 101, deliveryCommissionPct: 10 })
        .expect(400)
      const rule = await http()
        .post('/v1/admin/commission-rules')
        .set(auth('admin'))
        .send({ foodCommissionPct: 20, deliveryCommissionPct: 12.5 })
        .expect(201)
      expect(rule.body).toMatchObject({
        cityId: null,
        foodCommissionPct: '20.00',
        deliveryCommissionPct: '12.50',
        current: true,
      })
      const history = (
        await http().get('/v1/admin/commission-rules').set(auth('admin')).expect(200)
      ).body as Page<{ id: string; current: boolean }>
      expect(history.items[0]).toMatchObject({
        id: (rule.body as { id: string }).id,
        current: true,
      })
      expect(history.items.filter((item) => item.current)).toHaveLength(1)

      const [after] = await sql<Array<{ food: string; delivery: string }>>(
        `SELECT food_commission_pct::text AS food, delivery_commission_pct::text AS delivery
         FROM customer_order WHERE id = $1`,
        [order.id],
      )
      expect(after).toEqual(before)
      expect(
        await sql('SELECT service_commission_pct::text AS pct FROM restaurant WHERE id = $1', [R1]),
      ).toEqual(restaurantPct)

      // Los proveedores nuevos copian la regla vigente (ADR-14).
      const courier = await http()
        .post('/v1/admin/couriers')
        .set(auth('admin'))
        .send({
          email: 'moto.nuevo@corrientazo.demo',
          fullName: 'Moto Nuevo',
          phone: '3101112233',
          cityId: ARMENIA,
        })
        .expect(201)
      expect((courier.body as { serviceCommissionPct: string }).serviceCommissionPct).toBe('12.50')
      const restaurant = await http()
        .post('/v1/admin/restaurants')
        .set(auth('admin'))
        .send({
          name: 'Nuevo Corrientazo',
          email: 'nuevo.corrientazo@corrientazo.demo',
          cityId: ARMENIA,
          publicSector: 'Norte',
          operationalAddress: 'Calle 50 #10-10',
          latitude: 4.55,
          longitude: -75.66,
        })
        .expect(201)
      expect((restaurant.body as { serviceCommissionPct: string }).serviceCommissionPct).toBe(
        '20.00',
      )
    })

    it('tramos de domicilio: límites positivos y únicos, tarifas enteras ≥ 0, la tabla general no queda vacía', async () => {
      const list = async () =>
        (await http().get('/v1/admin/delivery-fee-tiers').set(auth('admin')).expect(200))
          .body as Page<{ id: string; maxKm: string; fee: string }>
      const initial = await list()
      expect(initial.items.map((tier) => Number(tier.maxKm))).toEqual(
        [...initial.items.map((tier) => Number(tier.maxKm))].sort((a, b) => a - b),
      )
      for (const body of [
        { maxKm: 0, fee: 1000 },
        { maxKm: 3, fee: -1 },
        { maxKm: 3, fee: 1000.5 },
      ]) {
        await http().post('/v1/admin/delivery-fee-tiers').set(auth('admin')).send(body).expect(400)
      }
      const duplicate = await http()
        .post('/v1/admin/delivery-fee-tiers')
        .set(auth('admin'))
        .send({ maxKm: Number(initial.items[0].maxKm), fee: 1 })
        .expect(409)
      expect((duplicate.body as ErrorBody).code).toBe('FEE_TIER_DUPLICATE')
      const created = (
        await http()
          .post('/v1/admin/delivery-fee-tiers')
          .set(auth('admin'))
          .send({ maxKm: 25.5, fee: 15000 })
          .expect(201)
      ).body as { id: string; maxKm: string; fee: string }
      expect(created).toMatchObject({ maxKm: '25.50', fee: '15000' })
      const patched = await http()
        .patch(`/v1/admin/delivery-fee-tiers/${created.id}`)
        .set(auth('admin'))
        .send({ fee: 16000 })
        .expect(200)
      expect((patched.body as { fee: string }).fee).toBe('16000')

      const all = await list()
      for (const tier of all.items.slice(1)) {
        await http()
          .delete(`/v1/admin/delivery-fee-tiers/${tier.id}`)
          .set(auth('admin'))
          .expect(204)
      }
      const last = await http()
        .delete(`/v1/admin/delivery-fee-tiers/${all.items[0].id}`)
        .set(auth('admin'))
        .expect(409)
      expect((last.body as ErrorBody).code).toBe('LAST_FEE_TIER')
      expect((await list()).total).toBe(1)
    })

    it('promociones de Corrientazo: crear, validar fechas, pausar y activar', async () => {
      const today = bogotaDate(new Date())
      const invalid = await http()
        .post('/v1/admin/platform-promotions')
        .set(auth('admin'))
        .send({
          name: 'Al revés',
          kind: 'FOOD',
          percent: 10,
          startsOn: today,
          endsOn: '2020-01-01',
        })
        .expect(400)
      expect((invalid.body as ErrorBody).message).toBe(
        'Completa el nombre, un porcentaje entre 1 y 100, y un rango de fechas válido.',
      )
      const created = (
        await http()
          .post('/v1/admin/platform-promotions')
          .set(auth('admin'))
          .send({
            name: 'Domicilio feliz',
            kind: 'DELIVERY',
            percent: 10,
            startsOn: today,
            endsOn: today,
          })
          .expect(201)
      ).body as { id: string; current: boolean; percent: string; active: boolean }
      expect(created).toMatchObject({ current: true, percent: '10.00', active: true })
      const paused = await http()
        .patch(`/v1/admin/platform-promotions/${created.id}`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(200)
      expect(paused.body).toMatchObject({ active: false, current: false })
      await http()
        .patch(`/v1/admin/platform-promotions/${created.id}`)
        .set(auth('admin'))
        .send({ startsOn: '2099-01-01' })
        .expect(400)
      await http()
        .patch(`/v1/admin/platform-promotions/${randomUUID()}`)
        .set(auth('admin'))
        .send({ active: true })
        .expect(404)
      const list = (
        await http().get('/v1/admin/platform-promotions').set(auth('admin')).expect(200)
      ).body as Page<{ id: string }>
      expect(list.items.map((item) => item.id)).toContain(created.id)
    })
  })
})
