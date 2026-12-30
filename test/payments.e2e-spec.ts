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
import { CheckoutExpiryTask } from '../src/modules/ordering/checkout/checkout-expiry.task.js'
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

  /** El último intento de cobro de la compra (D-16 admite varios). */
  const chargeOf = async (checkoutId: string) =>
    (
      await sql<Array<{ status: string; gateway_reference: string | null; status_detail: string }>>(
        `SELECT status, gateway_reference, status_detail FROM payment_transaction
         WHERE checkout_id = $1 AND transaction_type = 'CHARGE'
         ORDER BY created_at DESC, id DESC LIMIT 1`,
        [checkoutId],
      )
    )[0]
  /** Envejece la compra (el plazo de pago corre desde que se creó). */
  const age = (checkoutId: string, interval = '2 hours') =>
    Promise.all([
      sql(`UPDATE checkout SET created_at = now() - interval '${interval}' WHERE id = $1`, [
        checkoutId,
      ]),
      sql(
        `UPDATE payment_transaction SET created_at = now() - interval '${interval}'
         WHERE checkout_id = $1`,
        [checkoutId],
      ),
    ])
  const stockOf = async (product: number) =>
    Number(
      (
        await sql<Array<{ stock: number }>>('SELECT stock FROM product WHERE id = $1', [P(product)])
      )[0].stock,
    )
  const orderStatuses = async (checkoutId: string) =>
    (
      await sql<Array<{ status: string }>>(
        'SELECT status FROM customer_order WHERE checkout_id = $1 ORDER BY id',
        [checkoutId],
      )
    ).map((row) => row.status)
  const retry = (checkoutId: string, key: string = randomUUID()) =>
    http()
      .post(`/v1/checkouts/${checkoutId}/payment-attempts`)
      .set(auth('camila'))
      .set('Idempotency-Key', key)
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
      restaurant2: 'restaurante2@corrientazo.demo',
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
      // D-15: el restaurante solo ve si el pedido está pagado, sin montos ni referencias.
      expect((restaurant.body as { payment: unknown }).payment).toEqual({
        status: 'AWAITING_PAYMENT',
        label: 'Esperando pago',
      })
      expect((restaurant.body as { allowedTransitions: string[] }).allowedTransitions).toEqual([
        'REJECTED',
      ])
      expect(JSON.stringify(restaurant.body)).not.toMatch(
        /integrity|transactionId|gatewayReference/i,
      )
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
      expect((restaurantView.body as { payment: unknown }).payment).toEqual({
        status: 'PAID',
        label: 'Pagado',
      })
      expect(JSON.stringify(restaurantView.body)).not.toMatch(/integrity|transactionId/i)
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

  describe('expiración (D-12)', () => {
    it('pasada la hora anula el cobro, cancela los pedidos y devuelve el inventario una vez', async () => {
      const before = await stockOf(1)
      const checkout = await buy([1, 5])
      const fresh = await buy()
      expect(await stockOf(1)).toBe(before - 2)
      await age(checkout.id)

      const expired = await app.get(CheckoutExpiryTask).expire()
      expect(expired).toBeGreaterThanOrEqual(1)
      expect((await chargeOf(checkout.id)).status).toBe('VOIDED')
      expect(await orderStatuses(checkout.id)).toEqual(['CANCELLED', 'CANCELLED'])
      expect(await paymentStatuses(checkout.id)).toEqual(Array(4).fill('REJECTED'))
      expect((await chargeOf(fresh.id)).status).toBe('PENDING')
      expect(await orderStatuses(fresh.id)).toEqual(['PENDING'])
      expect(await stockOf(1)).toBe(before - 1)

      const history = await http()
        .get(`/v1/orders/${checkout.orders[0].id}`)
        .set(auth('camila'))
        .expect(200)
      expect(JSON.stringify(history.body)).toContain('el pago no se aprobó a tiempo')
      const own = (await http().get(`/v1/checkouts/${checkout.id}`).set(auth('camila')))
        .body as CheckoutBody
      expect(own.payment).toMatchObject({ status: 'VOIDED', expired: true, session: null })
      expect((own.payment as unknown as { retryAllowed: boolean }).retryAllowed).toBe(false)
      expect((await retry(checkout.id).expect(409)).body).toMatchObject({ code: 'PAYMENT_EXPIRED' })

      // Segunda pasada: idempotente, el inventario no se devuelve dos veces.
      await app.get(CheckoutExpiryTask).expire()
      expect(await stockOf(1)).toBe(before - 1)

      // D-13: el dinero que llega tarde no reactiva los pedidos; queda un reembolso pendiente.
      expect((await deliver(event(checkout, 'APPROVED')).expect(200)).body).toEqual({
        outcome: 'APPLIED',
      })
      expect(await orderStatuses(checkout.id)).toEqual(['CANCELLED', 'CANCELLED'])
      expect(
        await count(
          `SELECT count(*) AS n FROM payment_transaction
           WHERE checkout_id = $1 AND transaction_type = 'REFUND' AND status = 'PENDING'`,
          [checkout.id],
        ),
      ).toBe(2)
    })

    it('dos pasadas a la vez cancelan y devuelven el inventario una sola vez', async () => {
      const before = await stockOf(1)
      const checkout = await buy()
      await age(checkout.id)
      const task = app.get(CheckoutExpiryTask)
      await Promise.all([task.expire(), task.expire(), task.expire()])
      expect(await orderStatuses(checkout.id)).toEqual(['CANCELLED'])
      expect(await stockOf(1)).toBe(before)
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event
           WHERE order_id = $1 AND event_type = 'STATUS_CHANGED' AND to_status = 'CANCELLED'`,
          [checkout.orders[0].id],
        ),
      ).toBe(1)
    })

    it('una compra pagada no se cancela aunque pase la hora', async () => {
      const checkout = await buy()
      await deliver(event(checkout, 'APPROVED')).expect(200)
      await age(checkout.id)
      await app.get(CheckoutExpiryTask).expire()
      expect(await orderStatuses(checkout.id)).toEqual(['PENDING'])
      expect((await chargeOf(checkout.id)).status).toBe('APPROVED')
    })
  })

  describe('reintento de pago (D-16)', () => {
    it('tras un rechazo, el cliente reintenta con una referencia nueva dentro de la hora', async () => {
      const checkout = await buy([1, 5])
      await deliver(event(checkout, 'DECLINED')).expect(200)
      // Un rechazo no cancela los pedidos: se puede reintentar.
      expect(await orderStatuses(checkout.id)).toEqual(['PENDING', 'PENDING'])
      const own = (await http().get(`/v1/checkouts/${checkout.id}`).set(auth('camila')))
        .body as CheckoutBody & { payment: { retryAllowed: boolean; attempts: number } }
      expect(own.payment).toMatchObject({ status: 'DECLINED', retryAllowed: true, attempts: 1 })

      const key = randomUUID()
      const first = await retry(checkout.id, key).expect(201)
      const attempt = first.body as CheckoutBody['payment'] & { attempts: number }
      expect(attempt).toMatchObject({ status: 'PENDING', attempts: 2, amount: checkout.total })
      expect(attempt.transactionId).not.toBe(checkout.payment!.transactionId)
      expect(attempt.session).toMatchObject({ reference: attempt.transactionId })

      // Misma Idempotency-Key: el mismo intento, sin un cobro nuevo.
      const replay = await retry(checkout.id, key).expect(200)
      expect((replay.body as { transactionId: string }).transactionId).toBe(attempt.transactionId)
      // Con el intento abierto no se abre otro.
      expect((await retry(checkout.id).expect(409)).body).toMatchObject({
        code: 'PAYMENT_STILL_PENDING',
      })
      expect(
        await count(
          `SELECT count(*) AS n FROM payment_transaction
           WHERE checkout_id = $1 AND transaction_type = 'CHARGE'`,
          [checkout.id],
        ),
      ).toBe(2)
    })

    it('el intento nuevo aprobado paga los pedidos; un segundo cobro aprobado se reembolsa', async () => {
      const checkout = await buy()
      await deliver(event(checkout, 'DECLINED')).expect(200)
      const attempt = (await retry(checkout.id).expect(201)).body as NonNullable<
        CheckoutBody['payment']
      >
      const second = { ...checkout, payment: attempt }
      await deliver(event(second, 'APPROVED')).expect(200)
      expect(await paymentStatuses(checkout.id)).toEqual(['APPROVED', 'APPROVED'])
      expect((await retry(checkout.id).expect(409)).body).toMatchObject({
        code: 'PAYMENT_ALREADY_APPROVED',
      })

      // El primer intento (rechazado) llega aprobado después: es un cobro doble → reembolso.
      await deliver(
        event(checkout, 'APPROVED', { reference: checkout.payment!.transactionId }),
      ).expect(200)
      const refunds = await sql<Array<{ order_id: string | null; amount: string }>>(
        `SELECT order_id, amount FROM payment_transaction
         WHERE checkout_id = $1 AND transaction_type = 'REFUND'`,
        [checkout.id],
      )
      expect(refunds).toEqual([{ order_id: null, amount: checkout.total }])
      const admin = (await http().get('/v1/admin/refunds?limit=100').set(auth('admin')).expect(200))
        .body as Page<AdminRefund & { reason: string }>
      expect(admin.items.find((item) => item.order === null)).toMatchObject({
        reason: 'DUPLICATE_CHARGE',
        amount: checkout.total,
      })
    })

    it('reintentos simultáneos abren un solo intento', async () => {
      const checkout = await buy()
      await deliver(event(checkout, 'DECLINED')).expect(200)
      const responses = await Promise.all([
        retry(checkout.id),
        retry(checkout.id),
        retry(checkout.id),
      ])
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409])
      expect(
        await count(
          `SELECT count(*) AS n FROM payment_transaction
           WHERE checkout_id = $1 AND transaction_type = 'CHARGE'`,
          [checkout.id],
        ),
      ).toBe(2)
    })

    it('sin Idempotency-Key 400; compra ajena 404; con un pedido cerrado 409', async () => {
      const checkout = await buy([1, 5])
      await deliver(event(checkout, 'DECLINED')).expect(200)
      await http()
        .post(`/v1/checkouts/${checkout.id}/payment-attempts`)
        .set(auth('camila'))
        .expect(400)
      await http()
        .post(`/v1/checkouts/${checkout.id}/payment-attempts`)
        .set(auth('admin'))
        .set('Idempotency-Key', randomUUID())
        .expect(403)
      await http()
        .post(`/v1/checkouts/${randomUUID()}/payment-attempts`)
        .set(auth('camila'))
        .set('Idempotency-Key', randomUUID())
        .expect(404)
      const r2 = checkout.orders.find((order) => order.restaurant.id === demoId('r2'))!
      await http()
        .post(`/v1/restaurant/me/orders/${r2.id}/transitions`)
        .set(auth('restaurant2'))
        .send({ to: 'REJECTED' })
        .expect(200)
      expect((await retry(checkout.id).expect(409)).body).toMatchObject({
        code: 'PAYMENT_RETRY_ORDERS_CLOSED',
      })
    })
  })

  describe('pago obligatorio para preparar (D-15)', () => {
    it('el restaurante no puede confirmar un pedido sin pago aprobado (409 ORDER_PAYMENT_PENDING)', async () => {
      const checkout = await buy()
      const orderId = checkout.orders[0].id
      const response = await http()
        .post(`/v1/restaurant/me/orders/${orderId}/transitions`)
        .set(auth('restaurant'))
        .send({ to: 'CONFIRMED' })
      expect([response.status, (response.body as ErrorBody).code]).toEqual([
        409,
        'ORDER_PAYMENT_PENDING',
      ])
      // Rechazar sí se puede sin pago.
      const list = await http().get('/v1/restaurant/me/orders?limit=100').set(auth('restaurant'))
      const summary = (list.body as Page<{ id: string; payment: { label: string } }>).items.find(
        (item) => item.id === orderId,
      )
      expect(summary?.payment.label).toBe('Esperando pago')
      expect(await orderStatuses(checkout.id)).toEqual(['PENDING'])
      await deliver(event(checkout, 'APPROVED')).expect(200)
      await http()
        .post(`/v1/restaurant/me/orders/${orderId}/transitions`)
        .set(auth('restaurant'))
        .send({ to: 'CONFIRMED' })
        .expect(200)
    })

    it('solo se admite la pasarela: un medio en efectivo activo se rechaza con 422', async () => {
      await sql(
        `INSERT INTO platform_payment_method (code, label, channel, sort_order)
         VALUES ('EFECTIVO', 'Efectivo', 'CASH', 9) ON CONFLICT (code) DO UPDATE SET active = true`,
      )
      await http()
        .post('/v1/cart/items')
        .set(auth('camila'))
        .send({ type: 'PRODUCT', productId: P(1) })
        .expect(201)
      const response = await http()
        .post('/v1/checkouts')
        .set(auth('camila'))
        .set('Idempotency-Key', randomUUID())
        .send({
          addressId: demoId('a1'),
          mode: 'SCHEDULED',
          requestedFor: lunch,
          paymentMethodCode: 'EFECTIVO',
        })
      expect([response.status, (response.body as ErrorBody).code]).toEqual([
        422,
        'PAYMENT_METHOD_UNAVAILABLE',
      ])
      await sql(`UPDATE platform_payment_method SET active = false WHERE code = 'EFECTIVO'`)
      // Deja el carrito como estaba: la línea se compra en la siguiente prueba que lo use.
      await buy([])
    })
  })
})
