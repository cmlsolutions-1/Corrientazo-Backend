import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { haversineKm } from '../src/common/geo/haversine.js'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { deliveryFeeFor } from '../src/modules/finance/delivery-fee.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const ARMENIA = '4779d7bf-e0d4-50c4-ab81-2ac52d96496c'
const PEREIRA = '9182f582-02ca-5d9f-abf7-d4e831e599d0'
const A1 = demoId('a1')
const A2 = demoId('a2')
const P = (n: number) => demoId(`p${n}`)
const RATES = [2, 4, 6, 8, 10].map((maxKm, i) => ({ maxKm, fee: BigInt(4000 + i * 1000) }))
const DAY = 86_400_000

interface ErrorBody {
  code: string
  details?: Array<{ field: string; messages: string[] }>
}
interface Address {
  id: string
  label: string
  isDefault: boolean
}
interface CartItem {
  id: string
  type: string
  quantity: number
  unitPrice: string
  currentUnitPrice: string
  lineTotal: string
  priceChanged: boolean
  available: boolean
  issue: { code: string } | null
  options: Array<{ name: string; price: string }>
  productId: string | null
}
interface Cart {
  items: CartItem[]
  itemCount: number
  subtotal: string
  hasUnavailableItems: boolean
}
interface Blocker {
  code: string
  message: string
  restaurantId?: string
}
interface Quote {
  groups: Array<{
    restaurant: { id: string }
    subtotal: string
    distanceKm: number | null
    deliveryFee: string | null
    availability: { ok: boolean }
    blockers: Blocker[]
  }>
  foodSubtotal: string
  deliveryTotal: string
  total: string
  readyToConfirm: boolean
  blocker: Blocker | null
  blockers: Blocker[]
}

/** `HH:MM` en Bogotá, `days` días después de hoy (Bogotá es UTC-5 fijo). */
const bogotaAt = (days: number, time: string) =>
  `${bogotaDate(new Date(Date.now() + days * DAY))}T${time}:00-05:00`

describe('Cuenta del cliente y carrito (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })
  const addresses = async (who: string) =>
    (await http().get('/v1/me/addresses').set(auth(who)).expect(200)).body as Address[]
  const cart = async (who: string) =>
    (await http().get('/v1/cart').set(auth(who)).expect(200)).body as Cart
  const addItem = (who: string, body: Record<string, unknown>) =>
    http().post('/v1/cart/items').set(auth(who)).send(body)
  const quote = async (who: string, query: Record<string, string>) =>
    (await http().get('/v1/cart/quote').query(query).set(auth(who)).expect(200)).body as Quote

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
    tokens.camila = await login('cliente@corrientazo.demo')
    tokens.laura = await login('laura@corrientazo.demo')
    tokens.mariana = await login('mariana@corrientazo.demo')
    tokens.juan = await login('juan.c@corrientazo.demo')
    tokens.restaurant = await login('restaurante@corrientazo.demo')
    tokens.courier = await login('domiciliario@corrientazo.demo')
    tokens.admin = await login('admin@corrientazo.demo')
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('Autorización', () => {
    it('solo el rol CUSTOMER usa direcciones y carrito', async () => {
      for (const path of ['/v1/me/addresses', '/v1/cart', '/v1/cart/quote']) {
        await http().get(path).expect(401)
        for (const who of ['restaurant', 'courier', 'admin']) {
          await http().get(path).set(auth(who)).expect(403)
        }
      }
      await addItem('restaurant', { type: 'PRODUCT', productId: P(1) }).expect(403)
    })
  })

  describe('Direcciones', () => {
    it('lista las direcciones sembradas, la principal primero', async () => {
      const list = await addresses('camila')
      expect(list.map((address) => [address.label, address.isDefault])).toEqual([
        ['Casa', true],
        ['Oficina', false],
      ])
      expect(list[0]).toMatchObject({
        city: { name: 'Armenia' },
        sector: 'La Castellana',
        addressLine: 'Cra. 13 #9-22',
        latitude: '4.536900',
        longitude: '-75.680300',
      })
      expect(await addresses('laura')).toEqual([])
    })

    it('la primera dirección queda como principal', async () => {
      const response = await http()
        .post('/v1/me/addresses')
        .set(auth('laura'))
        .send({
          label: ' Casa ',
          cityId: ARMENIA,
          sector: 'Centro',
          addressLine: 'Calle 20 #14-10',
          latitude: 4.5389,
          longitude: -75.6725,
        })
        .expect(201)
      expect(response.body).toMatchObject({ label: 'Casa', isDefault: true, reference: '' })
    })

    it('valida campos, ciudad y coordenadas', async () => {
      const send = (body: Record<string, unknown>) =>
        http().post('/v1/me/addresses').set(auth('laura')).send(body)
      const missing = await send({ label: 'X' }).expect(400)
      expect((missing.body as ErrorBody).details?.map((detail) => detail.field).sort()).toEqual([
        'addressLine',
        'cityId',
        'sector',
      ])
      const base = { label: 'X', cityId: ARMENIA, sector: 'Centro', addressLine: 'Calle 1' }
      const city = await send({ ...base, cityId: demoId('no-existe') }).expect(400)
      expect((city.body as ErrorBody).code).toBe('INVALID_CITY')
      await send({ ...base, latitude: 4.5 }).expect(400)
      await send({ ...base, latitude: 95, longitude: -75 }).expect(400)
      await send({ ...base, sector: '   ' }).expect(400)
      await send({ ...base, userId: demoId('u-client') }).expect(400)
    })

    it('un cliente no ve ni toca las direcciones de otro (404)', async () => {
      await http().get(`/v1/me/addresses/${A1}`).set(auth('laura')).expect(404)
      await http()
        .patch(`/v1/me/addresses/${A1}`)
        .set(auth('laura'))
        .send({ label: 'Robada' })
        .expect(404)
      await http().delete(`/v1/me/addresses/${A1}`).set(auth('laura')).expect(404)
      const [row] = await sql<Array<{ label: string }>>(
        'SELECT label FROM customer_address WHERE id = $1',
        [A1],
      )
      expect(row.label).toBe('Casa')
      await http().get('/v1/me/addresses/no-es-uuid').set(auth('laura')).expect(404)
    })

    it('cambiar la principal es atómico y no se puede quedar sin principal', async () => {
      await http()
        .patch(`/v1/me/addresses/${A2}`)
        .set(auth('camila'))
        .send({ isDefault: true })
        .expect(200)
      expect((await addresses('camila')).map((a) => [a.label, a.isDefault])).toEqual([
        ['Oficina', true],
        ['Casa', false],
      ])
      const response = await http()
        .patch(`/v1/me/addresses/${A2}`)
        .set(auth('camila'))
        .send({ isDefault: false })
        .expect(409)
      expect((response.body as ErrorBody).code).toBe('DEFAULT_ADDRESS_REQUIRED')
      await http()
        .patch(`/v1/me/addresses/${A1}`)
        .set(auth('camila'))
        .send({ isDefault: true })
        .expect(200)
    })

    it('cambios simultáneos de principal dejan exactamente una', async () => {
      const created: string[] = []
      for (const label of ['Uno', 'Dos', 'Tres', 'Cuatro']) {
        const response = await http()
          .post('/v1/me/addresses')
          .set(auth('juan'))
          .send({ label, cityId: ARMENIA, sector: 'Centro', addressLine: `Calle ${label}` })
          .expect(201)
        created.push((response.body as Address).id)
      }
      const responses = await Promise.all(
        [...created, ...created].map((id) =>
          http().patch(`/v1/me/addresses/${id}`).set(auth('juan')).send({ isDefault: true }),
        ),
      )
      expect(responses.map((response) => response.status)).toEqual(Array(8).fill(200))
      const defaults = (await addresses('juan')).filter((address) => address.isDefault)
      expect(defaults).toHaveLength(1)

      // Creaciones simultáneas marcadas como principal: también una sola.
      await Promise.all(
        ['Cinco', 'Seis', 'Siete'].map((label) =>
          http()
            .post('/v1/me/addresses')
            .set(auth('juan'))
            .send({
              label,
              cityId: ARMENIA,
              sector: 'Centro',
              addressLine: 'Calle 9',
              isDefault: true,
            })
            .expect(201),
        ),
      )
      expect((await addresses('juan')).filter((address) => address.isDefault)).toHaveLength(1)
    })

    it('al borrar la principal pasa a serlo la más antigua', async () => {
      const list = await addresses('juan')
      const current = list.find((address) => address.isDefault)!
      await http().delete(`/v1/me/addresses/${current.id}`).set(auth('juan')).expect(204)
      const after = await addresses('juan')
      expect(after).toHaveLength(list.length - 1)
      expect(after.filter((address) => address.isDefault)).toHaveLength(1)
      const [oldest] = await sql<Array<{ id: string }>>(
        `SELECT id FROM customer_address WHERE user_id = $1 ORDER BY created_at, id LIMIT 1`,
        [demoId('u-client4')],
      )
      expect(after[0].id).toBe(oldest.id)
    })
  })

  describe('Carrito', () => {
    it('arranca vacío', async () => {
      expect(await cart('laura')).toEqual({
        items: [],
        itemCount: 0,
        subtotal: '0',
        hasUnavailableItems: false,
      })
    })

    it('nunca acepta precios del cliente (400 por campo no permitido)', async () => {
      for (const field of ['unitPrice', 'price', 'lineTotal']) {
        const response = await addItem('camila', {
          type: 'PRODUCT',
          productId: P(2),
          [field]: 1,
        }).expect(400)
        expect((response.body as ErrorBody).details?.[0].field).toBe(field)
      }
      await http()
        .patch(`/v1/cart/items/${demoId('x')}`)
        .set(auth('camila'))
        .send({ unitPrice: 1 })
        .expect(400)
    })

    it('agrega un producto con el precio del servidor y suma si se repite', async () => {
      await addItem('camila', { type: 'PRODUCT', productId: P(2), quantity: 2 }).expect(201)
      const response = await addItem('camila', { type: 'PRODUCT', productId: P(2) }).expect(201)
      const body = response.body as Cart
      expect(body.items).toHaveLength(1)
      expect(body.items[0]).toMatchObject({
        type: 'PRODUCT',
        productId: P(2),
        quantity: 3,
        unitPrice: '18000',
        currentUnitPrice: '18000',
        lineTotal: '54000',
        available: true,
        issue: null,
      })
      expect(body).toMatchObject({ itemCount: 3, subtotal: '54000' })
    })

    it('"agregar" simultáneos del mismo producto se suman en una sola línea', async () => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => addItem('mariana', { type: 'PRODUCT', productId: P(3) })),
      )
      expect(responses.map((response) => response.status)).toEqual(Array(5).fill(201))
      const body = await cart('mariana')
      expect(body.items.map((item) => item.quantity)).toEqual([5])
      await http().delete(`/v1/cart/items/${body.items[0].id}`).set(auth('mariana')).expect(204)
    })

    it('aplica la promoción ligada vigente y marca el cambio de precio', async () => {
      await sql(
        `INSERT INTO promotion (restaurant_id, product_id, name, promo_price, starts_on, ends_on)
         VALUES ($1, $2, 'Bandeja del día', 15000, $3, '2027-12-31')`,
        [demoId('r1'), P(2), bogotaDate(new Date())],
      )
      try {
        const [item] = (await cart('camila')).items
        expect(item).toMatchObject({
          unitPrice: '18000',
          currentUnitPrice: '15000',
          lineTotal: '45000',
          priceChanged: true,
        })
        // Al volver a agregar se guarda el precio vigente.
        const [merged] = (
          (await addItem('camila', { type: 'PRODUCT', productId: P(2) }).expect(201)).body as Cart
        ).items
        expect(merged).toMatchObject({ quantity: 4, unitPrice: '15000', priceChanged: false })
      } finally {
        await sql('DELETE FROM promotion WHERE product_id = $1', [P(2)])
      }
    })

    it('rechaza productos agotados, ocultos o sin inventario suficiente', async () => {
      const soldOut = await addItem('camila', { type: 'PRODUCT', productId: P(7) }).expect(409)
      expect((soldOut.body as ErrorBody).code).toBe('PRODUCT_SOLD_OUT')
      await sql('UPDATE product SET active = false WHERE id = $1', [P(1)])
      try {
        const hidden = await addItem('camila', { type: 'PRODUCT', productId: P(1) }).expect(404)
        expect((hidden.body as ErrorBody).code).toBe('PRODUCT_NOT_FOUND')
      } finally {
        await sql('UPDATE product SET active = true WHERE id = $1', [P(1)])
      }
      const [{ stock }] = await sql<Array<{ stock: number }>>(
        'SELECT stock FROM product WHERE id = $1',
        [P(1)],
      )
      const tooMany = await addItem('camila', {
        type: 'PRODUCT',
        productId: P(1),
        quantity: stock + 1,
      }).expect(409)
      expect((tooMany.body as ErrorBody).code).toBe('INSUFFICIENT_STOCK')
      await sql(`UPDATE restaurant SET active = false WHERE slug = 'fogon-abuela'`)
      try {
        const closed = await addItem('camila', { type: 'PRODUCT', productId: P(5) }).expect(409)
        expect((closed.body as ErrorBody).code).toBe('RESTAURANT_CLOSED')
      } finally {
        await sql(`UPDATE restaurant SET active = true WHERE slug = 'fogon-abuela'`)
      }
    })

    it('un producto que se agota después de agregarlo queda marcado, no desaparece', async () => {
      await sql('UPDATE product SET sold_out = true WHERE id = $1', [P(2)])
      try {
        const body = await cart('camila')
        expect(body.items[0]).toMatchObject({
          productId: P(2),
          available: false,
          issue: { code: 'PRODUCT_SOLD_OUT' },
        })
        expect(body).toMatchObject({ hasUnavailableItems: true, subtotal: '0' })
      } finally {
        await sql('UPDATE product SET sold_out = false WHERE id = $1', [P(2)])
      }
    })

    it('agrega una promoción independiente vigente; rechaza la ligada y la pausada', async () => {
      const promo = demoId('promo-r1-1')
      const response = await addItem('camila', { type: 'PROMOTION', promotionId: promo }).expect(
        201,
      )
      expect((response.body as Cart).items.find((item) => item.type === 'PROMOTION')).toMatchObject(
        { unitPrice: '21900', currentUnitPrice: '21900', available: true },
      )
      const [linked] = await sql<Array<{ id: string }>>(
        `INSERT INTO promotion (restaurant_id, product_id, name, promo_price, starts_on, ends_on)
         VALUES ($1, $2, 'Ligada', 10000, '2026-01-01', '2027-12-31') RETURNING id`,
        [demoId('r1'), P(1)],
      )
      try {
        const error = await addItem('camila', { type: 'PROMOTION', promotionId: linked.id }).expect(
          400,
        )
        expect((error.body as ErrorBody).code).toBe('LINKED_PROMOTION')
      } finally {
        await sql('DELETE FROM promotion WHERE id = $1', [linked.id])
      }
      await sql('UPDATE promotion SET active = false WHERE id = $1', [demoId('promo-r1-2')])
      try {
        const paused = await addItem('camila', {
          type: 'PROMOTION',
          promotionId: demoId('promo-r1-2'),
        }).expect(409)
        expect((paused.body as ErrorBody).code).toBe('PROMOTION_NOT_AVAILABLE')
      } finally {
        await sql('UPDATE promotion SET active = true WHERE id = $1', [demoId('promo-r1-2')])
      }
    })

    it('arma una comida al gusto con el precio de sus opciones', async () => {
      const response = await addItem('camila', {
        type: 'CUSTOM_MEAL',
        restaurantId: demoId('r1'),
        mealService: 'BREAKFAST',
        optionIds: [demoId('custom-r1-1'), demoId('custom-r1-3')],
      }).expect(201)
      const custom = (response.body as Cart).items.find((item) => item.type === 'CUSTOM_MEAL')!
      expect(custom).toMatchObject({
        name: 'Desayuno al gusto',
        mealService: 'BREAKFAST',
        quantity: 1,
        unitPrice: '9000',
        options: [
          { name: 'Arepa asada', group: 'Base', price: '2500' },
          { name: 'Huevos rancheros', group: 'Huevos', price: '6500' },
        ],
      })
    })

    it('valida la comida al gusto', async () => {
      const base = { type: 'CUSTOM_MEAL', restaurantId: demoId('r1'), mealService: 'BREAKFAST' }
      const wrongService = await addItem('camila', {
        ...base,
        optionIds: [demoId('custom-r1-1'), demoId('custom-r1-11')],
      }).expect(400)
      expect((wrongService.body as ErrorBody).code).toBe('INVALID_CUSTOM_MEAL')
      const otherRestaurant = await addItem('camila', {
        ...base,
        restaurantId: demoId('r2'),
        optionIds: [demoId('custom-r1-1')],
      }).expect(400)
      expect((otherRestaurant.body as ErrorBody).code).toBe('INVALID_CUSTOM_MEAL')
      const empty = await addItem('camila', { ...base, optionIds: [] }).expect(400)
      expect((empty.body as ErrorBody).details?.[0].messages).toContain(
        'Selecciona al menos una opción.',
      )
      await addItem('camila', {
        ...base,
        optionIds: [demoId('custom-r1-1'), demoId('custom-r1-1')],
      }).expect(400)
      await addItem('camila', {
        ...base,
        productId: P(1),
        optionIds: [demoId('custom-r1-1')],
      }).expect(400)
      await sql('UPDATE custom_menu_option SET active = false WHERE id = $1', [
        demoId('custom-r1-2'),
      ])
      try {
        await addItem('camila', { ...base, optionIds: [demoId('custom-r1-2')] }).expect(400)
      } finally {
        await sql('UPDATE custom_menu_option SET active = true WHERE id = $1', [
          demoId('custom-r1-2'),
        ])
      }
    })

    it('edita cantidad y nota, y otro cliente no puede tocar la línea (404)', async () => {
      const [line] = (await cart('camila')).items
      const updated = await http()
        .patch(`/v1/cart/items/${line.id}`)
        .set(auth('camila'))
        .send({ quantity: 2, note: ' Sin cebolla ' })
        .expect(200)
      expect((updated.body as Cart).items[0]).toMatchObject({ quantity: 2, note: 'Sin cebolla' })
      await http()
        .patch(`/v1/cart/items/${line.id}`)
        .set(auth('camila'))
        .send({ quantity: 0 })
        .expect(400)

      await http()
        .patch(`/v1/cart/items/${line.id}`)
        .set(auth('laura'))
        .send({ quantity: 9 })
        .expect(404)
      await http().delete(`/v1/cart/items/${line.id}`).set(auth('laura')).expect(404)
      expect((await cart('laura')).items).toEqual([])
      expect((await cart('camila')).items[0].quantity).toBe(2)
    })

    it('quita una línea', async () => {
      const before = await cart('camila')
      const custom = before.items.find((item) => item.type === 'CUSTOM_MEAL')!
      await http().delete(`/v1/cart/items/${custom.id}`).set(auth('camila')).expect(204)
      await http().delete(`/v1/cart/items/${custom.id}`).set(auth('camila')).expect(404)
      expect((await cart('camila')).items).toHaveLength(before.items.length - 1)
    })
  })

  describe('GET /v1/cart/quote', () => {
    let lauraAddress: string
    const lunch = bogotaAt(2, '12:30')

    beforeAll(async () => {
      lauraAddress = (await addresses('laura'))[0].id
      // Dos restaurantes de Armenia, solo almuerzos: p2 (r1) y p5 (r2).
      await addItem('laura', { type: 'PRODUCT', productId: P(2), quantity: 2 }).expect(201)
      await addItem('laura', { type: 'PRODUCT', productId: P(5) }).expect(201)
    })

    it('cotiza por restaurante: subtotal, distancia en línea recta y tarifa por tramos', async () => {
      const result = await quote('laura', {
        addressId: lauraAddress,
        mode: 'SCHEDULED',
        requestedFor: lunch,
      })
      const restaurants = await sql<Array<{ id: string; latitude: string; longitude: string }>>(
        'SELECT id, latitude, longitude FROM restaurant WHERE id = ANY($1)',
        [[demoId('r1'), demoId('r2')]],
      )
      const expected = [demoId('r1'), demoId('r2')].map((id) => {
        const restaurant = restaurants.find((row) => row.id === id)!
        const km =
          Math.round(
            haversineKm(
              { latitude: Number(restaurant.latitude), longitude: Number(restaurant.longitude) },
              { latitude: 4.5389, longitude: -75.6725 },
            ) * 100,
          ) / 100
        return { id, km, fee: deliveryFeeFor(km, RATES)!.toString() }
      })
      expect(result.groups.map((group) => group.restaurant.id)).toEqual([
        demoId('r1'),
        demoId('r2'),
      ])
      expect(
        result.groups.map((group) => [group.subtotal, group.distanceKm, group.deliveryFee]),
      ).toEqual([
        ['36000', expected[0].km, expected[0].fee],
        ['16000', expected[1].km, expected[1].fee],
      ])
      const delivery = BigInt(expected[0].fee) + BigInt(expected[1].fee)
      expect(result).toMatchObject({
        foodSubtotal: '52000',
        deliveryTotal: delivery.toString(),
        total: (52000n + delivery).toString(),
        readyToConfirm: true,
        blocker: null,
        blockers: [],
      })
    })

    it('bloquea fuera de horario con el mensaje del frontend', async () => {
      const result = await quote('laura', {
        addressId: lauraAddress,
        mode: 'SCHEDULED',
        requestedFor: bogotaAt(2, '20:00'),
      })
      expect(result.readyToConfirm).toBe(false)
      expect(result.groups.every((group) => !group.availability.ok)).toBe(true)
      expect(result.blocker).toEqual({
        code: 'OUTSIDE_SCHEDULE',
        restaurantId: demoId('r1'),
        message:
          'No puedes confirmar todavía. Cocina de Doña María: Fuera de horario: almuerzos disponibles de 11:00 a 16:30.',
      })
    })

    it('bloquea la programación fuera del rango del restaurante', async () => {
      const [r1] = await sql<Array<{ min_notice_minutes: number; max_schedule_days: number }>>(
        'SELECT min_notice_minutes, max_schedule_days FROM restaurant WHERE id = $1',
        [demoId('r1')],
      )
      const tooFar = await quote('laura', {
        addressId: lauraAddress,
        mode: 'SCHEDULED',
        requestedFor: bogotaAt(r1.max_schedule_days + 1, '12:30'),
      })
      expect(tooFar.blocker).toMatchObject({
        code: 'SCHEDULE_TOO_FAR',
        message: `Cocina de Doña María solo permite programar hasta ${r1.max_schedule_days} días.`,
      })
      const soon = new Date(Date.now() + 5 * 60_000).toISOString()
      const tooSoon = await quote('laura', {
        addressId: lauraAddress,
        mode: 'SCHEDULED',
        requestedFor: soon,
      })
      expect(tooSoon.blockers.map((blocker) => blocker.code)).toContain('SCHEDULE_TOO_SOON')
      expect(tooSoon.blocker?.message).toBe(
        `Cocina de Doña María requiere al menos ${r1.min_notice_minutes} minutos de anticipación.`,
      )
    })

    it('entrega inmediata: la disponibilidad se evalúa ahora', async () => {
      const result = await quote('laura', { addressId: lauraAddress })
      for (const group of result.groups) {
        expect(group.blockers.some((blocker) => blocker.code === 'OUTSIDE_SCHEDULE')).toBe(
          !group.availability.ok,
        )
      }
      expect(result.blockers.map((blocker) => blocker.code)).not.toContain('SCHEDULE_TOO_SOON')
    })

    it('bloquea sin dirección, con carrito vacío y con restaurante cerrado', async () => {
      const noAddress = await quote('laura', { mode: 'SCHEDULED', requestedFor: lunch })
      expect(noAddress.blocker).toEqual({
        code: 'ADDRESS_REQUIRED',
        message: 'Selecciona una dirección para continuar.',
      })
      const empty = await quote('mariana', {})
      expect(empty.blockers.map((blocker) => blocker.code)).toEqual([
        'ADDRESS_REQUIRED',
        'CART_EMPTY',
      ])
      expect(empty.groups).toEqual([])

      await sql(`UPDATE restaurant SET active = false WHERE slug = 'fogon-abuela'`)
      try {
        const closed = await quote('laura', {
          addressId: lauraAddress,
          mode: 'SCHEDULED',
          requestedFor: lunch,
        })
        expect(closed.blocker).toMatchObject({
          code: 'RESTAURANT_CLOSED',
          restaurantId: demoId('r2'),
          message: 'El Fogón de la Abuela está cerrado y no recibe domicilios en este momento.',
        })
      } finally {
        await sql(`UPDATE restaurant SET active = true WHERE slug = 'fogon-abuela'`)
      }
    })

    it('bloquea direcciones sin ubicación, de otra ciudad o fuera de cobertura', async () => {
      const noLocation = (
        await http()
          .post('/v1/me/addresses')
          .set(auth('laura'))
          .send({ label: 'Sin mapa', cityId: ARMENIA, sector: 'Centro', addressLine: 'Calle 2' })
          .expect(201)
      ).body as Address
      const withoutLocation = await quote('laura', {
        addressId: noLocation.id,
        mode: 'SCHEDULED',
        requestedFor: lunch,
      })
      expect(withoutLocation.blocker?.code).toBe('ADDRESS_WITHOUT_LOCATION')
      expect(withoutLocation.groups[0]).toMatchObject({ distanceKm: null, deliveryFee: null })

      const pereira = (
        await http()
          .post('/v1/me/addresses')
          .set(auth('laura'))
          .send({
            label: 'Pereira',
            cityId: PEREIRA,
            sector: 'Centro',
            addressLine: 'Calle 19',
            latitude: 4.8133,
            longitude: -75.6961,
          })
          .expect(201)
      ).body as Address
      const far = await quote('laura', {
        addressId: pereira.id,
        mode: 'SCHEDULED',
        requestedFor: lunch,
      })
      expect(far.blocker?.code).toBe('CITY_MISMATCH')
      expect(far.groups[0].deliveryFee).toBeNull()
      expect(far.groups[0].blockers.map((blocker) => blocker.code)).toEqual([
        'CITY_MISMATCH',
        'OUT_OF_COVERAGE',
      ])
    })

    it('bloquea si una línea ya no está disponible', async () => {
      await sql('UPDATE product SET sold_out = true WHERE id = $1', [P(5)])
      try {
        const result = await quote('laura', {
          addressId: lauraAddress,
          mode: 'SCHEDULED',
          requestedFor: lunch,
        })
        expect(result.blocker).toMatchObject({
          code: 'ITEMS_UNAVAILABLE',
          restaurantId: demoId('r2'),
        })
        expect(result.groups[1].subtotal).toBe('0')
      } finally {
        await sql('UPDATE product SET sold_out = false WHERE id = $1', [P(5)])
      }
    })

    it('valida el modo y la fecha; la dirección de otro cliente es 404', async () => {
      const bad = async (query: Record<string, string>) =>
        (await http().get('/v1/cart/quote').query(query).set(auth('laura')).expect(400))
          .body as ErrorBody
      expect((await bad({ mode: 'SCHEDULED' })).details?.[0].field).toBe('requestedFor')
      expect((await bad({ mode: 'ASAP', requestedFor: lunch })).details?.[0].field).toBe(
        'requestedFor',
      )
      await bad({ mode: 'LATER' })
      await bad({ mode: 'SCHEDULED', requestedFor: 'mañana' })
      await http().get('/v1/cart/quote').query({ addressId: A1 }).set(auth('laura')).expect(404)
    })
  })
})
