import { randomUUID } from 'node:crypto'
import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import {
  FAKE_WOMPI_CREDENTIALS,
  signFakeEvent,
} from '../src/modules/payments/gateway/fake.gateway.js'
import { integritySignature } from '../src/modules/payments/gateway/wompi-signatures.js'
import { PaymentExpiryTask } from '../src/modules/payments/payment-expiry.task.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const P = (n: number) => demoId(`p${n}`)
const DAY = 86_400_000

interface Session {
  publicKey: string
  reference: string
  amountInCents: string
  currency: string
  integritySignature: string
}
interface CheckoutBody {
  id: string
  total: string
  orders: Array<{
    id: string
    total: string
    restaurant: { id: string }
    payment: { food: string; delivery: string } | null
  }>
  payment: {
    transactionId: string
    status: string
    expired: boolean
    amount: string
    session: Session | null
  } | null
}
interface ErrorBody {
  code: string
}
interface AdminCharge {
  transactionId: string
  checkoutId: string
  status: string
  expired: boolean
  gatewayReference: string | null
  confirmedBy: { name: string } | null
  customer: { email: string }
  orders: Array<{ id: string }>
}
interface AdminRefund {
  id: string
  amount: string
  status: string
  order: { id: string }
  executedBy: { name: string } | null
}
interface Page<T> {
  items: T[]
  total: number
}

const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

describe('Pagos (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}
  const lunch = bogotaAt(2, '12:30')

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const count = async (query: string, params: unknown[] = []) =>
    Number((await sql<Array<{ n: string }>>(query, params))[0].n)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })

  /** Compra de Camila: p1 (r1) y, si se pide, p5 (r2) → dos pedidos y un solo cobro. */
  const buy = async (products: number[] = [1]): Promise<CheckoutBody> => {
    for (const product of products) {
      await http()
        .post('/v1/cart/items')
        .set(auth('camila'))
        .send({ type: 'PRODUCT', productId: P(product) })
        .expect(201)
    }
    const response = await http()
      .post('/v1/checkouts')
      .set(auth('camila'))
      .set('Idempotency-Key', randomUUID())
      .send({ addressId: demoId('a1'), mode: 'SCHEDULED', requestedFor: lunch })
    expect(response.status).toBe(201)
    return response.body as CheckoutBody
  }

  const event = (
    checkout: CheckoutBody,
    status: string,
    options: { amountInCents?: number; reference?: string; id?: string; now?: Date } = {},
  ) =>
    signFakeEvent(
      {
        id: options.id ?? `wompi-${randomUUID()}`,
        status,
        amount_in_cents: options.amountInCents ?? Number(checkout.payment!.amount) * 100,
        reference: options.reference ?? checkout.payment!.transactionId,
        currency: 'COP',
      },
      options.now,
    )
  const deliver = (signed: ReturnType<typeof signFakeEvent>, checksum = signed.checksum) =>
    http().post('/v1/webhooks/wompi').set('X-Event-Checksum', checksum).send(signed.body)

  const chargeOf = async (checkoutId: string) =>
    (
      await sql<Array<{ status: string; gateway_reference: string | null; status_detail: string }>>(
        `SELECT status, gateway_reference, status_detail FROM payment_transaction
         WHERE checkout_id = $1 AND transaction_type = 'CHARGE'`,
        [checkoutId],
      )
    )[0]
  const paymentStatuses = async (checkoutId: string) =>
    (
      await sql<Array<{ status: string }>>(
        `SELECT op.status FROM order_payment op JOIN customer_order o ON o.id = op.order_id
         WHERE o.checkout_id = $1`,
        [checkoutId],
      )
    ).map((row) => row.status)
  const paymentEvents = (checkoutId: string) =>
    count(
      `SELECT count(*) AS n FROM order_event e JOIN customer_order o ON o.id = e.order_id
       WHERE o.checkout_id = $1 AND e.event_type = 'PAYMENT_STATUS_CHANGED'`,
      [checkoutId],
    )
  const collect = (checkoutId: string, reference: string, who = 'admin') =>
    http().post(`/v1/admin/checkouts/${checkoutId}/collection`).set(auth(who)).send({ reference })
  const cancel = (orderId: string) =>
    http().post(`/v1/orders/${orderId}/cancel`).set(auth('camila')).send({})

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
      restaurant: 'restaurante@corrientazo.demo',
      courier: 'domiciliario@corrientazo.demo',
      admin: 'admin@corrientazo.demo',
    }
    for (const [who, email] of Object.entries(users)) tokens[who] = await login(email)
  })

  beforeEach(async () => {
    await sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [[P(1), P(5)]])
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('checkout', () => {
    it('un cobro único por compra con los datos firmados para Wompi; dos pagos por pedido', async () => {
      const checkout = await buy([1, 5])
      expect(checkout.orders).toHaveLength(2)
      const payment = checkout.payment!
      expect(payment).toMatchObject({ status: 'PENDING', expired: false, amount: checkout.total })
      const session = payment.session!
      expect(session).toMatchObject({
        publicKey: FAKE_WOMPI_CREDENTIALS.publicKey,
        reference: payment.transactionId,
        amountInCents: (BigInt(checkout.total) * 100n).toString(),
        currency: 'COP',
      })
      expect(session.integritySignature).toBe(
        integritySignature(
          session.reference,
          BigInt(session.amountInCents),
          'COP',
          FAKE_WOMPI_CREDENTIALS.integritySecret,
        ),
      )
      expect(
        await count('SELECT count(*) AS n FROM payment_transaction WHERE checkout_id = $1', [
          checkout.id,
        ]),
      ).toBe(1)
      expect((await paymentStatuses(checkout.id)).sort()).toEqual(Array(4).fill('PENDING'))
      for (const order of checkout.orders) {
        expect(order.payment).toEqual({ food: 'PENDING', delivery: 'PENDING' })
      }
    })

    it('el cliente ve el cobro en su compra y en el pedido; restaurante y domiciliario no', async () => {
      const checkout = await buy()
      const own = await http().get(`/v1/checkouts/${checkout.id}`).set(auth('camila')).expect(200)
      expect((own.body as CheckoutBody).payment?.status).toBe('PENDING')
      await http().get(`/v1/checkouts/${checkout.id}`).set(auth('laura')).expect(404)
      await http().get('/v1/checkouts/no-es-uuid').set(auth('camila')).expect(404)

      const orderId = checkout.orders[0].id
      const detail = await http().get(`/v1/orders/${orderId}`).set(auth('camila')).expect(200)
      expect((detail.body as { payment: unknown }).payment).toEqual({
        food: 'PENDING',
        delivery: 'PENDING',
      })
      const restaurant = await http()
        .get(`/v1/restaurant/me/orders/${orderId}`)
        .set(auth('restaurant'))
        .expect(200)
      expect(JSON.stringify(restaurant.body)).not.toMatch(/payment|integrity|transactionId/i)
      const courier = await http().get('/v1/courier/me/deliveries').set(auth('courier')).expect(200)
      expect(JSON.stringify(courier.body)).not.toMatch(/payment|integrity|transactionId/i)
    })
  })

  describe('webhook', () => {
    it('APPROVED aprueba todos los pedidos de la compra; luego el restaurante confirma', async () => {
      const checkout = await buy([1, 5])
      const signed = event(checkout, 'APPROVED')
      const response = await deliver(signed).expect(200)
      expect(response.body).toEqual({ outcome: 'APPLIED' })

      const charge = await chargeOf(checkout.id)
      expect(charge.status).toBe('APPROVED')
      expect(charge.gateway_reference).toBe((signed.body.data.transaction as { id: string }).id)
      expect(await paymentStatuses(checkout.id)).toEqual(Array(4).fill('APPROVED'))
      expect(await paymentEvents(checkout.id)).toBe(2)
      const own = (await http().get(`/v1/checkouts/${checkout.id}`).set(auth('camila')))
        .body as CheckoutBody
      expect(own.payment).toMatchObject({ status: 'APPROVED', session: null })

      for (const order of own.orders) {
        expect(order.payment).toEqual({ food: 'APPROVED', delivery: 'APPROVED' })
      }
      const r1Order = own.orders.find((order) => order.restaurant.id === demoId('r1'))!
      const restaurantView = await http()
        .get(`/v1/restaurant/me/orders/${r1Order.id}`)
        .set(auth('restaurant'))
        .expect(200)
      expect(JSON.stringify(restaurantView.body)).not.toMatch(/payment|integrity|transactionId/i)
      const confirmed = await http()
        .post(`/v1/restaurant/me/orders/${r1Order.id}/transitions`)
        .set(auth('restaurant'))
        .send({ to: 'CONFIRMED' })
        .expect(200)
      expect((confirmed.body as { status: string }).status).toBe('CONFIRMED')
    })

    it('duplicados y concurrentes se aplican una sola vez', async () => {
      const checkout = await buy([1, 5])
      const signed = event(checkout, 'APPROVED')
      const outcomes = await Promise.all(
        Array.from({ length: 5 }, () => deliver(signed).then((res) => res.body as object)),
      )
      expect(outcomes.filter((o) => JSON.stringify(o).includes('APPLIED'))).toHaveLength(1)
      expect(outcomes.filter((o) => JSON.stringify(o).includes('DUPLICATE'))).toHaveLength(4)
      expect(await paymentEvents(checkout.id)).toBe(2)
      expect((await deliver(signed).expect(200)).body).toEqual({ outcome: 'DUPLICATE' })
    })

    it('firma inválida o evento viejo: 401 sin cambios; cuerpo mal formado: 400', async () => {
      const checkout = await buy()
      const signed = event(checkout, 'APPROVED')
      const forged = await deliver(signed, 'f'.repeat(64)).expect(401)
      expect((forged.body as ErrorBody).code).toBe('INVALID_EVENT_SIGNATURE')
      const otherSecret = signFakeEvent(
        signed.body.data.transaction as Parameters<typeof signFakeEvent>[0],
        new Date(),
        'otro-secreto',
      )
      await deliver(otherSecret).expect(401)
      const old = event(checkout, 'APPROVED', { now: new Date(Date.now() - 2 * DAY) })
      await deliver(old).expect(401)
      const malformed = await http().post('/v1/webhooks/wompi').send({ hola: 1 }).expect(400)
      expect((malformed.body as ErrorBody).code).toBe('INVALID_EVENT')
      expect((await chargeOf(checkout.id)).status).toBe('PENDING')
      expect(await paymentStatuses(checkout.id)).toEqual(['PENDING', 'PENDING'])
    })

    it('otro monto se rechaza y otra referencia se ignora (200, sin cambios)', async () => {
      const checkout = await buy()
      const wrongAmount = event(checkout, 'APPROVED', { amountInCents: 100 })
      expect((await deliver(wrongAmount).expect(200)).body).toEqual({ outcome: 'REJECTED' })
      const unknown = event(checkout, 'APPROVED', { reference: randomUUID() })
      expect((await deliver(unknown).expect(200)).body).toEqual({ outcome: 'IGNORED' })
      const notUuid = event(checkout, 'APPROVED', { reference: 'COR-1050' })
      expect((await deliver(notUuid).expect(200)).body).toEqual({ outcome: 'IGNORED' })
      expect((await chargeOf(checkout.id)).status).toBe('PENDING')
    })

    it('APPROVED es final; un APPROVED después de un rechazo (reintento) sí se aplica', async () => {
      const paid = await buy()
      await deliver(event(paid, 'APPROVED')).expect(200)
      expect((await deliver(event(paid, 'DECLINED')).expect(200)).body).toEqual({
        outcome: 'IGNORED',
      })
      expect((await chargeOf(paid.id)).status).toBe('APPROVED')

      const retried = await buy()
      await deliver(event(retried, 'DECLINED')).expect(200)
      expect((await chargeOf(retried.id)).status).toBe('DECLINED')
      expect(await paymentStatuses(retried.id)).toEqual(['PENDING', 'PENDING'])
      expect((await deliver(event(retried, 'APPROVED')).expect(200)).body).toEqual({
        outcome: 'APPLIED',
      })
      expect(await paymentStatuses(retried.id)).toEqual(['APPROVED', 'APPROVED'])
    })

    it('el simulador (fake) entra por el mismo camino; solo para las compras propias', async () => {
      const checkout = await buy()
      await http()
        .post(`/v1/dev/payments/checkouts/${checkout.id}/events`)
        .set(auth('laura'))
        .send({ status: 'APPROVED' })
        .expect(404)
      const simulated = await http()
        .post(`/v1/dev/payments/checkouts/${checkout.id}/events`)
        .set(auth('camila'))
        .send({ status: 'APPROVED' })
        .expect(200)
      expect(simulated.body).toMatchObject({ outcome: 'APPLIED' })
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])
      await http()
        .post(`/v1/dev/payments/checkouts/${checkout.id}/events`)
        .set(auth('restaurant'))
        .send({ status: 'APPROVED' })
        .expect(403)
    })
  })

  describe('recaudo manual (inconsistencia 46)', () => {
    it('aprueba toda la compra; un webhook posterior no duplica nada', async () => {
      const checkout = await buy([1, 5])
      const response = await collect(checkout.id, 'WOMPI-MANUAL-001').expect(200)
      const charge = response.body as AdminCharge
      expect(charge).toMatchObject({
        status: 'APPROVED',
        gatewayReference: 'WOMPI-MANUAL-001',
        confirmedBy: { name: expect.any(String) as string },
        customer: { email: 'cliente@corrientazo.demo' },
      })
      expect(charge.orders).toHaveLength(2)
      expect(await paymentStatuses(checkout.id)).toEqual(Array(4).fill('APPROVED'))
      expect(await paymentEvents(checkout.id)).toBe(2)

      const webhook = event(checkout, 'APPROVED', { id: 'WOMPI-MANUAL-001' })
      expect((await deliver(webhook).expect(200)).body).toEqual({ outcome: 'DUPLICATE' })
      expect(await paymentEvents(checkout.id)).toBe(2)
      const [row] = await sql<Array<{ confirmed_by_user_id: string | null }>>(
        `SELECT confirmed_by_user_id FROM payment_transaction WHERE id = $1`,
        [charge.transactionId],
      )
      expect(row.confirmed_by_user_id).not.toBeNull()
    })

    it('referencia repetida (sin distinguir mayúsculas) o compra ya cobrada: 409', async () => {
      const first = await buy()
      const second = await buy()
      await collect(first.id, 'REF-UNICA-42').expect(200)
      const repeated = await collect(second.id, 'ref-unica-42').expect(409)
      expect((repeated.body as ErrorBody).code).toBe('PAYMENT_REFERENCE_TAKEN')
      const again = await collect(first.id, 'OTRA-REF').expect(409)
      expect((again.body as ErrorBody).code).toBe('PAYMENT_ALREADY_COLLECTED')
      expect((await chargeOf(second.id)).status).toBe('PENDING')
    })

    it('solo SUPERADMIN; validación y 404', async () => {
      const checkout = await buy()
      await collect(checkout.id, 'X-1', 'camila').expect(403)
      await collect(checkout.id, 'X-1', 'restaurant').expect(403)
      await collect(checkout.id, 'X-1', 'courier').expect(403)
      await http().post(`/v1/admin/checkouts/${checkout.id}/collection`).send({}).expect(401)
      const invalid = await collect(checkout.id, 'con espacios').expect(400)
      expect((invalid.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      await collect(randomUUID(), 'X-2').expect(404)
      await http().get('/v1/admin/checkouts/pending-collection').set(auth('camila')).expect(403)
    })

    it('las compras por corroborar listan los cobros sin aprobar', async () => {
      const pending = await buy()
      const paid = await buy()
      await collect(paid.id, `PAGADA-${randomUUID()}`).expect(200)
      const page = (
        await http()
          .get('/v1/admin/checkouts/pending-collection?limit=100')
          .set(auth('admin'))
          .expect(200)
      ).body as Page<AdminCharge>
      const ids = page.items.map((item) => item.checkoutId)
      expect(ids).toContain(pending.id)
      expect(ids).not.toContain(paid.id)
    })
  })

  describe('reembolsos y anulación', () => {
    it('cancelar un pedido pagado deja un REFUND pendiente; el admin lo ejecuta', async () => {
      const checkout = await buy()
      const orderId = checkout.orders[0].id
      await deliver(event(checkout, 'APPROVED')).expect(200)
      await cancel(orderId).expect(200)

      const refunds = await sql<Array<{ id: string; amount: string; status: string }>>(
        `SELECT id, amount, status FROM payment_transaction
         WHERE order_id = $1 AND transaction_type = 'REFUND'`,
        [orderId],
      )
      expect(refunds).toHaveLength(1)
      expect(refunds[0]).toMatchObject({ amount: checkout.orders[0].total, status: 'PENDING' })
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])

      const list = (await http().get('/v1/admin/refunds?limit=100').set(auth('admin')).expect(200))
        .body as Page<AdminRefund>
      expect(list.items.map((item) => item.id)).toContain(refunds[0].id)

      const executed = await http()
        .post(`/v1/admin/refunds/${refunds[0].id}/execution`)
        .set(auth('admin'))
        .send({ reference: `REEMBOLSO-${orderId.slice(0, 8)}` })
        .expect(200)
      expect(executed.body as AdminRefund).toMatchObject({
        status: 'APPROVED',
        executedBy: { name: expect.any(String) as string },
      })
      expect(await paymentStatuses(checkout.id)).toEqual(['REFUNDED', 'REFUNDED'])
      const again = await http()
        .post(`/v1/admin/refunds/${refunds[0].id}/execution`)
        .set(auth('admin'))
        .send({ reference: 'OTRA' })
        .expect(409)
      expect((again.body as ErrorBody).code).toBe('REFUND_NOT_PENDING')
      const detail = await http().get(`/v1/orders/${orderId}`).set(auth('camila')).expect(200)
      expect((detail.body as { payment: unknown }).payment).toEqual({
        food: 'REFUNDED',
        delivery: 'REFUNDED',
      })
      await http()
        .post(`/v1/admin/refunds/${refunds[0].id}/execution`)
        .set(auth('camila'))
        .send({ reference: 'X' })
        .expect(403)
    })

    it('rechazar un pedido no pagado anula su cobro (REJECTED) sin reembolso', async () => {
      const checkout = await buy()
      const orderId = checkout.orders[0].id
      await http()
        .post(`/v1/restaurant/me/orders/${orderId}/transitions`)
        .set(auth('restaurant'))
        .send({ to: 'REJECTED' })
        .expect(200)
      expect(await paymentStatuses(checkout.id)).toEqual(['REJECTED', 'REJECTED'])
      expect(
        await count(`SELECT count(*) AS n FROM payment_transaction WHERE order_id = $1`, [orderId]),
      ).toBe(0)
    })

    it('un pago que llega después de cancelar se aprueba y queda con reembolso pendiente', async () => {
      const checkout = await buy()
      const orderId = checkout.orders[0].id
      await cancel(orderId).expect(200)
      expect(await paymentStatuses(checkout.id)).toEqual(['REJECTED', 'REJECTED'])
      expect((await deliver(event(checkout, 'APPROVED')).expect(200)).body).toEqual({
        outcome: 'APPLIED',
      })
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])
      expect(
        await count(
          `SELECT count(*) AS n FROM payment_transaction
           WHERE order_id = $1 AND transaction_type = 'REFUND' AND status = 'PENDING'`,
          [orderId],
        ),
      ).toBe(1)
    })

    it('pago y cancelación simultáneos: un solo reembolso', async () => {
      const checkout = await buy()
      const orderId = checkout.orders[0].id
      await Promise.all([deliver(event(checkout, 'APPROVED')), cancel(orderId)])
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])
      expect(
        await count(
          `SELECT count(*) AS n FROM payment_transaction
           WHERE order_id = $1 AND transaction_type = 'REFUND'`,
          [orderId],
        ),
      ).toBe(1)
    })
  })

  describe('expiración', () => {
    it('expira solo el cobro (no los pedidos); un APPROVED tardío se acepta', async () => {
      const checkout = await buy()
      const fresh = await buy()
      await sql(
        `UPDATE payment_transaction SET created_at = now() - interval '2 hours'
         WHERE checkout_id = $1`,
        [checkout.id],
      )
      const expired = await app.get(PaymentExpiryTask).expire()
      expect(expired).toBeGreaterThanOrEqual(1)
      expect((await chargeOf(checkout.id)).status).toBe('VOIDED')
      expect((await chargeOf(fresh.id)).status).toBe('PENDING')
      expect(await paymentStatuses(checkout.id)).toEqual(['PENDING', 'PENDING'])
      const [order] = await sql<Array<{ status: string }>>(
        'SELECT status FROM customer_order WHERE id = $1',
        [checkout.orders[0].id],
      )
      expect(order.status).toBe('PENDING')

      const own = (await http().get(`/v1/checkouts/${checkout.id}`).set(auth('camila')))
        .body as CheckoutBody
      expect(own.payment).toMatchObject({ status: 'VOIDED', expired: true, session: null })
      const page = (
        await http()
          .get('/v1/admin/checkouts/pending-collection?limit=100')
          .set(auth('admin'))
          .expect(200)
      ).body as Page<AdminCharge>
      expect(page.items.find((item) => item.checkoutId === checkout.id)?.expired).toBe(true)

      // Segunda pasada: no hay nada más que expirar de esta compra.
      await app.get(PaymentExpiryTask).expire()
      expect((await deliver(event(checkout, 'APPROVED')).expect(200)).body).toEqual({
        outcome: 'APPLIED',
      })
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])
    })
  })
})
