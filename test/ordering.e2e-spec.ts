import { randomUUID } from 'node:crypto'
import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const ARMENIA = '4779d7bf-e0d4-50c4-ab81-2ac52d96496c'
const R1 = demoId('r1')
const R2 = demoId('r2')
const P = (n: number) => demoId(`p${n}`)
const DAY = 86_400_000

interface ErrorBody {
  code: string
  message: string
  details?: unknown
}
interface QuoteGroup {
  restaurant: { id: string }
  subtotal: string
  deliveryFee: string | null
  foodDiscount: string
  deliveryDiscount: string
  platformPromotionNames: string[]
  total: string
}
interface Quote {
  groups: QuoteGroup[]
  foodDiscount: string
  deliveryDiscount: string
  total: string
  readyToConfirm: boolean
}
interface OrderSummary {
  id: string
  orderNumber: string
  checkoutId: string
  status: string
  restaurant: { id: string }
  foodSubtotal: string
  deliveryFee: string
  foodDiscount: string
  deliveryDiscount: string
  platformPromotionNames: string[]
  total: string
  itemCount: number
  scheduledFor: string | null
}
interface OrderDetail extends OrderSummary {
  items: Array<{ type: string; name: string; quantity: number; options: unknown[] }>
  history: Array<{ type: string; fromStatus: string | null; toStatus: string | null }>
}
interface CheckoutBody {
  id: string
  total: string
  orders: OrderSummary[]
}
interface RestaurantOrder {
  id: string
  orderNumber: string
  status: string
  customer: { name: string }
  foodCommission: string
  restaurantNet: string
}
interface Page<T> {
  items: T[]
  total: number
}

/** `HH:MM` en Bogotá, `days` días después de hoy (Bogotá es UTC-5 fijo). */
const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

describe('Checkout y pedidos (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}
  const addressOf: Record<string, string> = {}
  const lunch = bogotaAt(2, '12:30')
  const scheduled = (who: string) => ({
    addressId: addressOf[who],
    mode: 'SCHEDULED',
    requestedFor: lunch,
  })

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })
  const addItem = (who: string, body: Record<string, unknown>) =>
    http().post('/v1/cart/items').set(auth(who)).send(body).expect(201)
  const quote = async (who: string) =>
    (await http().get('/v1/cart/quote').query(scheduled(who)).set(auth(who)).expect(200))
      .body as Quote
  const checkout = (who: string, key: string = randomUUID(), body = scheduled(who)) =>
    http().post('/v1/checkouts').set(auth(who)).set('Idempotency-Key', key).send(body)
  const stock = async (n: number) =>
    Number(
      (await sql<Array<{ stock: number }>>('SELECT stock FROM product WHERE id = $1', [P(n)]))[0]
        .stock,
    )
  const count = async (query: string, params: unknown[] = []) =>
    Number((await sql<Array<{ n: string }>>(query, params))[0].n)
  const transition = (who: string, id: string, to: string) =>
    http().post(`/v1/restaurant/me/orders/${id}/transitions`).set(auth(who)).send({ to })
  /** Un pedido de un solo producto, listo para probar transiciones. */
  const orderOf = async (who: string, product: number, quantity = 1) => {
    await addItem(who, { type: 'PRODUCT', productId: P(product), quantity })
    const response = await checkout(who).expect(201)
    const body = response.body as CheckoutBody & { id: string }
    return { ...body.orders[0], checkoutId: body.id }
  }
  /** D-15: el restaurante solo confirma pedidos pagados; aquí el admin corrobora el recaudo. */
  const pay = (order: { checkoutId: string }) =>
    http()
      .post(`/v1/admin/checkouts/${order.checkoutId}/collection`)
      .set(auth('admin'))
      .send({ reference: `RECAUDO-${randomUUID()}` })
      .expect(200)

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
      juan: 'juan.c@corrientazo.demo',
      restaurant: 'restaurante@corrientazo.demo',
      restaurant2: 'restaurante2@corrientazo.demo',
      courier: 'domiciliario@corrientazo.demo',
      admin: 'admin@corrientazo.demo',
    }
    for (const [who, email] of Object.entries(users)) tokens[who] = await login(email)
    addressOf.camila = demoId('a1')
    for (const who of ['laura', 'mariana', 'juan']) {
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

  afterAll(async () => {
    await testApp?.close()
  })

  describe('POST /v1/checkouts', () => {
    let first: CheckoutBody
    const key = randomUUID()

    it('crea un pedido por restaurante con las copias, y el total es el de la cotización', async () => {
      // Promociones de Corrientazo: 20 % de comida no cabe en la comisión (15 %); 10 % sí.
      await sql(
        `INSERT INTO platform_promotion (name, kind, percent, starts_on, ends_on) VALUES
         ('Comida grande', 'FOOD', 20, '2020-01-01', '2099-12-31'),
         ('Comida feliz', 'FOOD', 10, '2020-01-01', '2099-12-31'),
         ('Domicilio feliz', 'DELIVERY', 10, '2020-01-01', '2099-12-31')`,
      )
      const [option1, option2] = await sql<Array<{ id: string }>>(
        `SELECT o.id FROM custom_menu_option o JOIN menu_option_group g ON g.id = o.option_group_id
         WHERE o.restaurant_id = $1 AND g.meal_service = 'LUNCH' AND o.active
         ORDER BY g.sort_order, o.name LIMIT 2`,
        [R1],
      )
      const stockBefore = [await stock(2), await stock(5)]
      await addItem('camila', {
        type: 'PRODUCT',
        productId: P(2),
        quantity: 2,
        note: 'Sin cebolla',
      })
      await addItem('camila', { type: 'PROMOTION', promotionId: demoId('promo-r1-2') })
      await addItem('camila', {
        type: 'CUSTOM_MEAL',
        restaurantId: R1,
        mealService: 'LUNCH',
        optionIds: [option1.id, option2.id],
      })
      await addItem('camila', { type: 'PRODUCT', productId: P(5) })

      const quoted = await quote('camila')
      expect(quoted.readyToConfirm).toBe(true)
      for (const group of quoted.groups) {
        expect(group.platformPromotionNames).toEqual(['Comida feliz', 'Domicilio feliz'])
        const subtotal = BigInt(group.subtotal)
        const fee = BigInt(group.deliveryFee!)
        expect(group.foodDiscount).toBe(((subtotal + 5n) / 10n).toString())
        expect(group.deliveryDiscount).toBe(((fee + 5n) / 10n).toString())
      }

      const response = await checkout('camila', key).expect(201)
      first = response.body as CheckoutBody
      expect(first.orders.map((order) => order.restaurant.id).sort()).toEqual([R1, R2].sort())
      expect(first.total).toBe(quoted.total)
      for (const order of first.orders) {
        const group = quoted.groups.find((item) => item.restaurant.id === order.restaurant.id)!
        expect(order).toMatchObject({
          status: 'PENDING',
          foodSubtotal: group.subtotal,
          deliveryFee: group.deliveryFee,
          foodDiscount: group.foodDiscount,
          deliveryDiscount: group.deliveryDiscount,
          total: group.total,
          scheduledFor: new Date(lunch).toISOString(),
          platformPromotionNames: ['Comida feliz', 'Domicilio feliz'],
        })
        expect(order.orderNumber).toMatch(/^COR-1\d{3}$/)
      }

      // Copias en la BD: comisiones del restaurante y por defecto de domicilio; netos intactos.
      const rows = await sql<
        Array<{
          restaurant_id: string
          food_subtotal: string
          food_commission_pct: string
          delivery_commission_pct: string
          food_commission_amount: string
          restaurant_net_amount: string
          courier_net_amount: string
          delivery_fee: string
          prep_estimate_minutes: number
        }>
      >('SELECT * FROM customer_order WHERE checkout_id = $1', [first.id])
      for (const row of rows) {
        expect(row.delivery_commission_pct).toBe('10.00')
        const commission = (BigInt(row.food_subtotal) * 15n + 50n) / 100n
        expect(row.food_commission_pct).toBe('15.00')
        expect(row.food_commission_amount).toBe(commission.toString())
        expect(row.restaurant_net_amount).toBe((BigInt(row.food_subtotal) - commission).toString())
        const fee = BigInt(row.delivery_fee)
        expect(row.courier_net_amount).toBe((fee - (fee + 5n) / 10n).toString())
      }
      const items = await sql<
        Array<{ item_type: string; promotion_id: string | null; note: string }>
      >(
        `SELECT i.item_type, i.promotion_id, i.note FROM order_item i
         JOIN customer_order o ON o.id = i.order_id WHERE o.checkout_id = $1 ORDER BY i.item_type`,
        [first.id],
      )
      expect(items.map((item) => item.item_type)).toEqual([
        'CUSTOM_MEAL',
        'PRODUCT',
        'PRODUCT',
        'PROMOTION',
      ])
      expect(items.find((item) => item.note === 'Sin cebolla')).toBeDefined()
      expect(
        await count(
          `SELECT count(*) AS n FROM order_item_option x JOIN order_item i ON i.id = x.order_item_id
           JOIN customer_order o ON o.id = i.order_id WHERE o.checkout_id = $1`,
          [first.id],
        ),
      ).toBe(2)
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event e JOIN customer_order o ON o.id = e.order_id
           WHERE o.checkout_id = $1 AND e.event_type = 'CREATED'`,
          [first.id],
        ),
      ).toBe(2)
      expect([await stock(2), await stock(5)]).toEqual([stockBefore[0] - 2, stockBefore[1] - 1])
      const cart = await http().get('/v1/cart').set(auth('camila')).expect(200)
      expect((cart.body as { items: unknown[] }).items).toEqual([])

      await sql('UPDATE platform_promotion SET active = false')
    })

    it('la misma Idempotency-Key devuelve el mismo checkout (200) sin duplicar nada', async () => {
      const orders = await count('SELECT count(*) AS n FROM customer_order')
      const stockNow = await stock(2)
      const replay = await checkout('camila', key).expect(200)
      expect(replay.body).toEqual(first)
      expect(await count('SELECT count(*) AS n FROM customer_order')).toBe(orders)
      expect(
        await count('SELECT count(*) AS n FROM checkout WHERE idempotency_key = $1', [key]),
      ).toBe(1)
      expect(await stock(2)).toBe(stockNow)
    })

    it('una clave reutilizada para otra compra u otro cliente es 409; sin clave, 400', async () => {
      const otherMode = await checkout('camila', key, {
        addressId: addressOf.camila,
        mode: 'ASAP',
      } as ReturnType<typeof scheduled>).expect(409)
      expect((otherMode.body as ErrorBody).code).toBe('IDEMPOTENCY_KEY_REUSED')
      const otherCustomer = await checkout('laura', key).expect(409)
      expect((otherCustomer.body as ErrorBody).code).toBe('IDEMPOTENCY_KEY_REUSED')

      const missing = await http()
        .post('/v1/checkouts')
        .set(auth('camila'))
        .send(scheduled('camila'))
        .expect(400)
      expect((missing.body as ErrorBody).code).toBe('IDEMPOTENCY_KEY_REQUIRED')
      await checkout('camila', 'no-es-uuid').expect(400)
    })

    it('con el carrito vacío o bloqueado no crea nada (422 con los motivos de la cotización)', async () => {
      const before = await count('SELECT count(*) AS n FROM checkout')
      const empty = await checkout('camila').expect(422)
      expect(empty.body).toMatchObject({
        code: 'CHECKOUT_BLOCKED',
        message: 'Agrega productos al carrito antes de confirmar el pedido.',
      })
      await addItem('camila', { type: 'PRODUCT', productId: P(2) })
      const night = await checkout('camila', randomUUID(), {
        ...scheduled('camila'),
        requestedFor: bogotaAt(2, '23:30'),
      }).expect(422)
      expect(
        (night.body as { details: { blockers: Array<{ code: string }> } }).details.blockers,
      ).toEqual([expect.objectContaining({ code: 'OUTSIDE_SCHEDULE' })])
      expect(await count('SELECT count(*) AS n FROM checkout')).toBe(before)
      await http()
        .delete(`/v1/cart/items/${await onlyCartItem('camila')}`)
        .set(auth('camila'))
    })

    it('valida el cuerpo y el medio de pago', async () => {
      await addItem('camila', { type: 'PRODUCT', productId: P(2) })
      const extra = await checkout('camila', randomUUID(), {
        ...scheduled('camila'),
        total: '1',
      } as ReturnType<typeof scheduled>).expect(400)
      expect((extra.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      const cash = await checkout('camila', randomUUID(), {
        ...scheduled('camila'),
        paymentMethodCode: 'CASH',
      } as ReturnType<typeof scheduled>).expect(422)
      expect((cash.body as ErrorBody).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      await http()
        .delete(`/v1/cart/items/${await onlyCartItem('camila')}`)
        .set(auth('camila'))
    })

    it('si un precio cambió, actualiza el carrito y pide revisar (409); la clave sigue libre', async () => {
      await addItem('juan', { type: 'PRODUCT', productId: P(1) })
      await sql('UPDATE product SET price = price + 1000 WHERE id = $1', [P(1)])
      try {
        const retryKey = randomUUID()
        const changed = await checkout('juan', retryKey).expect(409)
        expect((changed.body as ErrorBody).code).toBe('PRICES_CHANGED')
        const cart = (await http().get('/v1/cart').set(auth('juan')).expect(200)).body as {
          items: Array<{ priceChanged: boolean; unitPrice: string }>
        }
        expect(cart.items[0]).toMatchObject({ priceChanged: false, unitPrice: '13000' })
        expect(
          await count('SELECT count(*) AS n FROM checkout WHERE idempotency_key = $1', [retryKey]),
        ).toBe(0)
        const created = await checkout('juan', retryKey).expect(201)
        expect((created.body as CheckoutBody).orders[0].foodSubtotal).toBe('13000')
      } finally {
        await sql('UPDATE product SET price = price - 1000 WHERE id = $1', [P(1)])
      }
    })

    it('dos checkouts compiten por la última unidad: uno gana y el otro no deja nada a medias', async () => {
      await sql('UPDATE product SET stock = 1 WHERE id = $1', [P(1)])
      await addItem('laura', { type: 'PRODUCT', productId: P(1) })
      await addItem('mariana', { type: 'PRODUCT', productId: P(1) })
      const before = await count('SELECT count(*) AS n FROM checkout')

      const responses = await Promise.all([checkout('laura'), checkout('mariana')])
      const statuses = responses.map((response) => response.status).sort()
      expect(statuses[0]).toBe(201)
      // El perdedor choca en el UPDATE … WHERE stock >= q (409) o, si llegó después del commit
      // del ganador, ya ve el producto sin inventario en la revalidación (422).
      expect([409, 422]).toContain(statuses[1])
      const loser = responses.find((response) => response.status !== 201)!
      expect(['INSUFFICIENT_STOCK', 'CHECKOUT_BLOCKED']).toContain((loser.body as ErrorBody).code)

      expect(await stock(1)).toBe(0)
      expect(await count('SELECT count(*) AS n FROM checkout')).toBe(before + 1)
      const carts = await count(
        `SELECT count(*) AS n FROM cart_item i JOIN cart c ON c.id = i.cart_id
         WHERE c.user_id = ANY($1)`,
        [[demoId('u-client2'), demoId('u-client3')]],
      )
      expect(carts).toBe(1) // el carrito del perdedor sigue intacto
      await sql('UPDATE product SET stock = 15 WHERE id = $1', [P(1)])
      await sql(
        `DELETE FROM cart_item WHERE cart_id IN (SELECT id FROM cart WHERE user_id = ANY($1))`,
        [[demoId('u-client2'), demoId('u-client3')]],
      )
    })
  })

  describe('pedidos del cliente', () => {
    it('lista solo los propios y el detalle trae el historial; uno ajeno es 404', async () => {
      const page = (await http().get('/v1/orders').set(auth('camila')).expect(200))
        .body as Page<OrderSummary>
      expect(page.total).toBeGreaterThanOrEqual(2)
      const customers = await sql<Array<{ customer_id: string }>>(
        'SELECT DISTINCT customer_id FROM customer_order WHERE id = ANY($1)',
        [page.items.map((order) => order.id)],
      )
      expect(customers).toEqual([{ customer_id: demoId('u-client') }])

      const detail = (
        await http().get(`/v1/orders/${page.items[0].id}`).set(auth('camila')).expect(200)
      ).body as OrderDetail
      expect(detail.history[0]).toMatchObject({ type: 'CREATED', toStatus: 'PENDING' })
      expect(detail.items.length).toBeGreaterThan(0)
      expect(detail).not.toHaveProperty('foodCommission')

      const foreign = await http()
        .get(`/v1/orders/${page.items[0].id}`)
        .set(auth('laura'))
        .expect(404)
      expect((foreign.body as ErrorBody).code).toBe('ORDER_NOT_FOUND')
      await http().get('/v1/orders/no-es-uuid').set(auth('camila')).expect(404)
      await http().get('/v1/orders').set(auth('restaurant')).expect(403)
    })

    it('cancelar un pendiente devuelve el inventario una sola vez', async () => {
      const before = await stock(2)
      const order = await orderOf('laura', 2, 3)
      expect(await stock(2)).toBe(before - 3)

      const cancelled = await http()
        .post(`/v1/orders/${order.id}/cancel`)
        .set(auth('laura'))
        .expect(200)
      expect((cancelled.body as OrderDetail).status).toBe('CANCELLED')
      expect(await stock(2)).toBe(before)
      const again = await http()
        .post(`/v1/orders/${order.id}/cancel`)
        .set(auth('laura'))
        .expect(409)
      expect((again.body as ErrorBody).code).toBe('ORDER_INVALID_TRANSITION')
      expect(await stock(2)).toBe(before)
      await http().post(`/v1/orders/${order.id}/cancel`).set(auth('mariana')).expect(404)
    })

    it('dos cancelaciones simultáneas: una gana y el inventario vuelve una sola vez', async () => {
      const before = await stock(5)
      const order = await orderOf('mariana', 5, 2)
      const responses = await Promise.all([
        http().post(`/v1/orders/${order.id}/cancel`).set(auth('mariana')),
        http().post(`/v1/orders/${order.id}/cancel`).set(auth('mariana')),
      ])
      expect(responses.map((response) => response.status).sort()).toEqual([200, 409])
      expect(await stock(5)).toBe(before)
      const [row] = await sql<Array<{ status: string; stock_released_at: Date | null }>>(
        'SELECT status, stock_released_at FROM customer_order WHERE id = $1',
        [order.id],
      )
      expect(row.status).toBe('CANCELLED')
      expect(row.stock_released_at).not.toBeNull()
      expect(
        await count(
          `SELECT count(*) AS n FROM order_event WHERE order_id = $1 AND event_type = 'STATUS_CHANGED'`,
          [order.id],
        ),
      ).toBe(1)
    })

    it('no se cancela después de que el restaurante lo confirma', async () => {
      const order = await orderOf('laura', 1)
      await pay(order)
      await transition('restaurant', order.id, 'CONFIRMED').expect(200)
      const late = await http().post(`/v1/orders/${order.id}/cancel`).set(auth('laura')).expect(409)
      expect((late.body as ErrorBody).message).toBe(
        'Solo puedes cancelar un pedido que el restaurante aún no ha aceptado.',
      )
    })
  })

  describe('pedidos del restaurante', () => {
    it('avanza CONFIRMED → PREPARING → READY con un evento por transición', async () => {
      const order = await orderOf('juan', 2)
      const queue = (
        await http().get('/v1/restaurant/me/orders').set(auth('restaurant')).expect(200)
      ).body as Page<RestaurantOrder>
      expect(queue.items.map((item) => item.id)).toContain(order.id)
      // FIFO: del más antiguo al más reciente.
      const numbers = queue.items.map((item) => Number(item.orderNumber.slice(4)))
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
      expect(queue.items.find((item) => item.id === order.id)!.customer.name).toBe('Juan Camilo')
      await pay(order)

      for (const to of ['CONFIRMED', 'PREPARING', 'READY']) {
        const response = await transition('restaurant', order.id, to).expect(200)
        expect((response.body as { status: string }).status).toBe(to)
      }
      const detail = (
        await http().get(`/v1/restaurant/me/orders/${order.id}`).set(auth('restaurant')).expect(200)
      ).body as OrderDetail & RestaurantOrder
      expect(detail.history.map((event) => [event.type, event.fromStatus, event.toStatus])).toEqual(
        [
          ['CREATED', null, 'PENDING'],
          // Fase 6: asignación automática en el checkout.
          ['COURIER_ASSIGNED', null, null],
          ['STATUS_CHANGED', 'PENDING', 'CONFIRMED'],
          ['STATUS_CHANGED', 'CONFIRMED', 'PREPARING'],
          ['STATUS_CHANGED', 'PREPARING', 'READY'],
        ],
      )
      expect(BigInt(detail.foodCommission) + BigInt(detail.restaurantNet)).toBe(18000n)

      const ready = (
        await http()
          .get('/v1/restaurant/me/orders')
          .query({ filter: 'READY' })
          .set(auth('restaurant'))
          .expect(200)
      ).body as Page<RestaurantOrder>
      expect(ready.items.map((item) => item.id)).toContain(order.id)
      const search = (
        await http()
          .get('/v1/restaurant/me/orders')
          .query({ filter: 'READY', q: 'juan cam' })
          .set(auth('restaurant'))
          .expect(200)
      ).body as Page<RestaurantOrder>
      expect(search.items.map((item) => item.id)).toEqual([order.id])
    })

    it('rechaza transiciones inválidas, de otro restaurante (404) y de otros roles (403)', async () => {
      const order = await orderOf('juan', 2)
      const skip = await transition('restaurant', order.id, 'READY').expect(409)
      expect((skip.body as ErrorBody).code).toBe('ORDER_INVALID_TRANSITION')
      const other = await transition('restaurant2', order.id, 'CONFIRMED').expect(404)
      expect((other.body as ErrorBody).code).toBe('ORDER_NOT_FOUND')
      await http().get(`/v1/restaurant/me/orders/${order.id}`).set(auth('restaurant2')).expect(404)
      await transition('camila', order.id, 'CONFIRMED').expect(403)
      await transition('courier', order.id, 'CONFIRMED').expect(403)
      await http().post(`/v1/orders/${order.id}/cancel`).set(auth('restaurant')).expect(403)
      const bad = await transition('restaurant', order.id, 'CANCELLED').expect(400)
      expect((bad.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      await transition('restaurant', order.id, 'ON_THE_WAY').expect(400)
    })

    it('rechazar devuelve el inventario una sola vez', async () => {
      const before = await stock(2)
      const order = await orderOf('juan', 2, 2)
      expect(await stock(2)).toBe(before - 2)
      await transition('restaurant', order.id, 'REJECTED').expect(200)
      expect(await stock(2)).toBe(before)
      await transition('restaurant', order.id, 'CONFIRMED').expect(409)
      expect(await stock(2)).toBe(before)
      const nuevos = (
        await http()
          .get('/v1/restaurant/me/orders')
          .query({ filter: 'NEW' })
          .set(auth('restaurant'))
          .expect(200)
      ).body as Page<RestaurantOrder>
      expect(nuevos.items.every((item) => item.status === 'PENDING')).toBe(true)
      expect(nuevos.items.map((item) => item.id)).not.toContain(order.id)
    })
  })

  async function onlyCartItem(who: string): Promise<string> {
    const cart = (await http().get('/v1/cart').set(auth(who)).expect(200)).body as {
      items: Array<{ id: string }>
    }
    return cart.items[0].id
  }
})
