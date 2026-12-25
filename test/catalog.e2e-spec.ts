import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { bogotaDate } from '../src/common/time/bogota.js'
import { DEMO_PASSWORD, demoProducts } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { PricingService } from '../src/modules/catalog/pricing/pricing.service.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const ARMENIA = '4779d7bf-e0d4-50c4-ab81-2ac52d96496c'
const PEREIRA = '9182f582-02ca-5d9f-abf7-d4e831e599d0'
const P = (n: number) => demoId(`p${n}`)
const VISIBLE = demoProducts.filter((product) => !product.soldOut).length

const SUMMARY_KEYS = [
  'allowsScheduling',
  'currentPrice',
  'description',
  'id',
  'imageUrl',
  'mealService',
  'name',
  'prepMinutes',
  'price',
  'productType',
  'promotion',
  'restaurant',
  'stock',
]

interface Summary {
  id: string
  name: string
  price: string
  currentPrice: string
  mealService: string
  productType: string
  promotion: { id: string; promoPrice: string } | null
  restaurant: { id: string; name: string; active: boolean; city: { id: string } }
}
interface ProductPage {
  items: Summary[]
  total: number
}
interface ErrorBody {
  statusCode: number
  code: string
  details?: Array<{ field: string; messages: string[] }>
}

describe('Catálogo y oferta (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}
  const today = bogotaDate(new Date())

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })
  const list = async (query: Record<string, string | number> = {}) =>
    (await http().get('/v1/products').query(query).expect(200)).body as ProductPage
  const ids = (page: ProductPage) => page.items.map((item) => item.id)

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
    tokens.r1 = await login('restaurante@corrientazo.demo')
    tokens.r2 = await login('restaurante2@corrientazo.demo')
    tokens.customer = await login('cliente@corrientazo.demo')
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('GET /v1/products (público)', () => {
    it('lista los productos visibles y no agotados, sin campos internos', async () => {
      const page = await list({ limit: 100 })
      expect(page.total).toBe(VISIBLE)
      expect(ids(page)).not.toContain(P(7)) // agotado
      expect(ids(page)).not.toContain(P(16)) // agotado
      for (const item of page.items) {
        expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS)
        expect(Object.keys(item.restaurant).sort()).toEqual([
          'active',
          'city',
          'id',
          'name',
          'publicSector',
          'slug',
        ])
      }
      const names = page.items.map((item) => item.name)
      expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    })

    it('filtra por ciudad, servicio y tipo', async () => {
      expect((await list({ cityId: ARMENIA })).total).toBe(7) // r1 (4) + r2 (4) − p7 agotado
      expect(ids(await list({ cityId: ARMENIA, mealService: 'BREAKFAST' }))).toEqual([P(3)])
      const combos = await list({ type: 'COMBO' })
      expect(combos.items.every((item) => item.productType === 'COMBO')).toBe(true)
      expect(combos.total).toBe(5) // p4, p6, p12, p20, p24 (p16 agotado)
      const pereiraDinner = await list({ cityId: PEREIRA, mealService: 'DINNER' })
      expect(pereiraDinner.items.map((item) => item.name)).toEqual([
        'Arroz mixto',
        'Crema de ahuyama',
      ])
    })

    it('busca sin tildes ni mayúsculas en nombre, ingredientes y restaurante', async () => {
      expect(ids(await list({ q: 'CHICHARRON' }))).toEqual([P(2)]) // ingrediente "chicharrón"
      expect(ids(await list({ q: 'sancocho' }))).toEqual([P(5)])
      const byRestaurant = await list({ q: 'fogon de la abuela', limit: 100 })
      expect(
        byRestaurant.items.every((item) => item.restaurant.name === 'El Fogón de la Abuela'),
      ).toBe(true)
      expect(byRestaurant.total).toBe(3)
      // Los comodines de LIKE se buscan literalmente.
      expect((await list({ q: '%' })).total).toBe(0)
      expect((await list({ q: '_' })).total).toBe(0)
    })

    it('pagina con limit y offset', async () => {
      const page = await list({ limit: 5, offset: VISIBLE - 2 })
      expect(page.total).toBe(VISIBLE)
      expect(page.items).toHaveLength(2)
    })

    it('excluye los productos ocultos y los de restaurantes suspendidos', async () => {
      await sql('UPDATE product SET active = false WHERE id = $1', [P(1)])
      await sql(`UPDATE restaurant SET active = false WHERE slug = 'fogon-abuela'`)
      try {
        const page = await list({ cityId: ARMENIA })
        expect(ids(page).sort()).toEqual([P(2), P(3), P(4)].sort())
      } finally {
        await sql('UPDATE product SET active = true WHERE id = $1', [P(1)])
        await sql(`UPDATE restaurant SET active = true WHERE slug = 'fogon-abuela'`)
      }
    })

    it('un producto sin inventario sigue en la lista (el frontend lo muestra sin dejar agregarlo)', async () => {
      await sql('UPDATE product SET stock = 0 WHERE id = $1', [P(2)])
      try {
        expect(ids(await list({ cityId: ARMENIA }))).toContain(P(2))
      } finally {
        await sql('UPDATE product SET stock = 15 WHERE id = $1', [P(2)])
      }
    })

    it('valida los filtros', async () => {
      for (const query of [
        { mealService: 'BRUNCH' },
        { type: 'PLATE' },
        { cityId: 'armenia' },
        { limit: 500 },
        { offset: -1 },
        { foo: 'bar' },
      ]) {
        const response = await http().get('/v1/products').query(query).expect(400)
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      }
    })
  })

  describe('GET /v1/products/:id (público)', () => {
    it('devuelve el detalle con ingredientes en orden y alérgenos', async () => {
      const response = await http()
        .get(`/v1/products/${P(1)}`)
        .expect(200)
      expect(response.body).toMatchObject({
        id: P(1),
        name: 'Frijoles con todo',
        price: '12000',
        currentPrice: '12000',
        promotion: null,
        soldOut: false,
        ingredients: ['Frijoles', 'arroz', 'carne', 'ensalada', 'maduro y bebida'],
        allergens: ['Huevo'],
        restaurant: { slug: 'cocina-dona-maria', active: true, city: { name: 'Armenia' } },
      })
      expect(Object.keys(response.body as object).sort()).toEqual(
        [...SUMMARY_KEYS, 'allergens', 'ingredients', 'rating', 'soldOut'].sort(),
      )
    })

    it('muestra un producto agotado con soldOut (el frontend dice "Agotado")', async () => {
      const response = await http()
        .get(`/v1/products/${P(7)}`)
        .expect(200)
      expect(response.body).toMatchObject({ soldOut: true, stock: 0 })
    })

    it('muestra el restaurante suspendido con active: false ("Restaurante cerrado")', async () => {
      await sql(`UPDATE restaurant SET active = false WHERE slug = 'fogon-abuela'`)
      try {
        const response = await http()
          .get(`/v1/products/${P(5)}`)
          .expect(200)
        expect(response.body).toMatchObject({ restaurant: { active: false } })
      } finally {
        await sql(`UPDATE restaurant SET active = true WHERE slug = 'fogon-abuela'`)
      }
    })

    it('un producto oculto, inexistente o con id inválido es 404', async () => {
      await sql('UPDATE product SET active = false WHERE id = $1', [P(1)])
      try {
        await http()
          .get(`/v1/products/${P(1)}`)
          .expect(404)
      } finally {
        await sql('UPDATE product SET active = true WHERE id = $1', [P(1)])
      }
      await http()
        .get(`/v1/products/${demoId('no-existe')}`)
        .expect(404)
      const response = await http().get('/v1/products/abc').expect(404)
      expect((response.body as ErrorBody).code).toBe('PRODUCT_NOT_FOUND')
    })
  })

  describe('GET /v1/menu-option-groups (público)', () => {
    it('lista los grupos de referencia por servicio y en orden', async () => {
      const all = (await http().get('/v1/menu-option-groups').expect(200)).body as unknown[]
      expect(all).toHaveLength(23)
      const breakfast = await http()
        .get('/v1/menu-option-groups')
        .query({ mealService: 'BREAKFAST' })
        .expect(200)
      expect((breakfast.body as Array<{ name: string }>).map((group) => group.name)).toEqual([
        'Base',
        'Huevos',
        'Proteína',
        'Acompañamiento',
        'Fruta',
        'Bebida',
      ])
      await http().get('/v1/menu-option-groups').query({ mealService: 'X' }).expect(400)
    })
  })

  describe('Autorización de /v1/restaurant/me/*', () => {
    it('exige autenticación y rol RESTAURANT', async () => {
      await http().get('/v1/restaurant/me/products').expect(401)
      await http().get('/v1/restaurant/me/products').set(auth('customer')).expect(403)
      await http().get('/v1/restaurant/me/promotions').set(auth('customer')).expect(403)
      await http().get('/v1/restaurant/me/custom-menu-options').set(auth('customer')).expect(403)
    })

    it('el producto de otro restaurante es 404, no 403', async () => {
      await http()
        .get(`/v1/restaurant/me/products/${P(1)}`)
        .set(auth('r2'))
        .expect(404)
      const response = await http()
        .patch(`/v1/restaurant/me/products/${P(1)}`)
        .set(auth('r2'))
        .send({ soldOut: true })
        .expect(404)
      expect((response.body as ErrorBody).code).toBe('PRODUCT_NOT_FOUND')
      const [row] = await sql<Array<{ sold_out: boolean }>>(
        'SELECT sold_out FROM product WHERE id = $1',
        [P(1)],
      )
      expect(row.sold_out).toBe(false)
    })

    it('la promoción y la opción del menú de otro restaurante son 404', async () => {
      const promo = demoId('promo-r1-1')
      await http().get(`/v1/restaurant/me/promotions/${promo}`).set(auth('r2')).expect(404)
      await http()
        .patch(`/v1/restaurant/me/promotions/${promo}`)
        .set(auth('r2'))
        .send({ active: false })
        .expect(404)
      const option = demoId('custom-r1-1')
      await http()
        .get(`/v1/restaurant/me/custom-menu-options/${option}`)
        .set(auth('r2'))
        .expect(404)
      await http()
        .patch(`/v1/restaurant/me/custom-menu-options/${option}`)
        .set(auth('r2'))
        .send({ active: false })
        .expect(404)
      // No se puede ligar una promoción a un producto ajeno.
      await http()
        .post('/v1/restaurant/me/promotions')
        .set(auth('r2'))
        .send({ productId: P(1), name: 'Robo', promoPrice: 1000, startsOn: today, endsOn: today })
        .expect(404)
    })

    it('cada restaurante lista solo lo suyo', async () => {
      const own = await http().get('/v1/restaurant/me/products').set(auth('r2')).expect(200)
      expect((own.body as { total: number }).total).toBe(4)
      const promos = await http().get('/v1/restaurant/me/promotions').set(auth('r2')).expect(200)
      expect((promos.body as { total: number }).total).toBe(0)
      const options = await http()
        .get('/v1/restaurant/me/custom-menu-options')
        .set(auth('r1'))
        .expect(200)
      expect(options.body).toHaveLength(20)
    })
  })

  describe('Productos del restaurante', () => {
    let productId: string

    it('crea un producto con servicio y tipo, ingredientes y alérgenos', async () => {
      const response = await http()
        .post('/v1/restaurant/me/products')
        .set(auth('r1'))
        .send({
          name: '  Ajiaco santafereño ',
          mealService: 'LUNCH',
          productType: 'DISH',
          price: 21000,
          stock: 8,
          ingredients: ['Ajiaco', 'arroz', 'aguacate'],
          allergens: ['huevo', 'Lácteos', 'lácteos'],
          imageUrl: 'https://images.example.com/ajiaco.jpg',
        })
        .expect(201)
      const body = response.body as Record<string, unknown>
      productId = body.id as string
      expect(body).toMatchObject({
        name: 'Ajiaco santafereño',
        price: '21000',
        stock: 8,
        active: true,
        soldOut: false,
        allowsScheduling: true,
        prepMinutes: 30,
        description: '',
        ingredients: ['Ajiaco', 'arroz', 'aguacate'],
        allergens: ['Huevo', 'Lácteos'],
        promotion: null,
      })
      // "huevo" reutiliza el alérgeno "Huevo" del catálogo.
      const [row] = await sql<Array<{ n: string }>>(
        `SELECT count(*) AS n FROM allergen WHERE lower(name) = 'huevo'`,
      )
      expect(row.n).toBe('1')
      expect(ids(await list({ q: 'santafereno' }))).toEqual([productId])
    })

    it('agotar lo saca del catálogo público; reactivar lo devuelve', async () => {
      await http()
        .patch(`/v1/restaurant/me/products/${productId}`)
        .set(auth('r1'))
        .send({ soldOut: true })
        .expect(200)
      expect(ids(await list({ cityId: ARMENIA, limit: 100 }))).not.toContain(productId)
      await http()
        .patch(`/v1/restaurant/me/products/${productId}`)
        .set(auth('r1'))
        .send({ soldOut: false })
        .expect(200)
      expect(ids(await list({ cityId: ARMENIA, limit: 100 }))).toContain(productId)
    })

    it('ocultar lo saca del catálogo y del detalle público', async () => {
      await http()
        .patch(`/v1/restaurant/me/products/${productId}`)
        .set(auth('r1'))
        .send({ active: false })
        .expect(200)
      await http().get(`/v1/products/${productId}`).expect(404)
      const own = await http().get(`/v1/restaurant/me/products/${productId}`).set(auth('r1'))
      expect(own.body).toMatchObject({ active: false })
      await http()
        .patch(`/v1/restaurant/me/products/${productId}`)
        .set(auth('r1'))
        .send({ active: true })
        .expect(200)
    })

    it('edita inventario y reemplaza ingredientes y alérgenos', async () => {
      const response = await http()
        .patch(`/v1/restaurant/me/products/${productId}`)
        .set(auth('r1'))
        .send({ stock: 0, ingredients: ['Ajiaco'], allergens: [] })
        .expect(200)
      expect(response.body).toMatchObject({ stock: 0, ingredients: ['Ajiaco'], allergens: [] })
    })

    it('las ediciones simultáneas del inventario no se pierden ni fallan', async () => {
      const responses = await Promise.all(
        [3, 4, 5, 6, 7].map((stock) =>
          http().patch(`/v1/restaurant/me/products/${productId}`).set(auth('r1')).send({ stock }),
        ),
      )
      expect(responses.every((response) => response.status === 200)).toBe(true)
      const [row] = await sql<Array<{ stock: number }>>('SELECT stock FROM product WHERE id = $1', [
        productId,
      ])
      expect([3, 4, 5, 6, 7]).toContain(row.stock)
    })

    it('valida la creación con un mensaje por campo', async () => {
      const missing = await http()
        .post('/v1/restaurant/me/products')
        .set(auth('r1'))
        .send({ name: 'Solo nombre' })
        .expect(400)
      expect((missing.body as ErrorBody).details?.map((detail) => detail.field).sort()).toEqual([
        'mealService',
        'price',
        'productType',
        'stock',
      ])
      const base = { name: 'X', mealService: 'LUNCH', productType: 'DISH', price: 1000, stock: 1 }
      for (const invalid of [
        { price: 0 },
        { price: 10.5 },
        { price: '1000' },
        { stock: -1 },
        { name: '   ' },
        { mealService: 'Almuerzos' },
        { productType: 'PLATE' },
        { imageUrl: 'ftp://x/y.png' },
        { ingredients: [''] },
        { restaurantId: demoId('r2') },
        { soldOut: 'yes' },
      ]) {
        const response = await http()
          .post('/v1/restaurant/me/products')
          .set(auth('r1'))
          .send({ ...base, ...invalid })
        expect(response.status).toBe(400)
        expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR')
      }
    })
  })

  describe('Promociones del restaurante', () => {
    let linkedId: string

    it('liga una promoción a un producto y cambia su precio de hoy', async () => {
      const response = await http()
        .post('/v1/restaurant/me/promotions')
        .set(auth('r1'))
        .send({
          productId: P(2),
          name: 'Bandeja del día',
          promoPrice: 15000,
          startsOn: today,
          endsOn: '2027-12-31',
        })
        .expect(201)
      linkedId = (response.body as { id: string }).id
      expect(response.body).toMatchObject({
        kind: 'PRODUCT',
        productId: P(2),
        description: null,
        originalPrice: null,
        promoPrice: '15000',
        active: true,
        current: true,
      })
      const detail = await http()
        .get(`/v1/products/${P(2)}`)
        .expect(200)
      expect(detail.body).toMatchObject({
        price: '18000',
        currentPrice: '15000',
        promotion: { id: linkedId, promoPrice: '15000' },
      })
      const pricing = app.get(PricingService)
      expect(await pricing.currentUnitPrice({ id: P(2), price: 18000n }, new Date())).toBe(15000n)
    })

    it('aparece en "promociones para hoy" con los datos heredados del producto', async () => {
      const response = await http()
        .get('/v1/promotions/current')
        .query({ cityId: ARMENIA })
        .expect(200)
      const body = response.body as { total: number; items: Array<Record<string, unknown>> }
      expect(body.total).toBe(3) // 2 independientes sembradas + la ligada
      expect(body.items.find((item) => item.id === linkedId)).toMatchObject({
        kind: 'PRODUCT',
        mealService: 'LUNCH',
        originalPrice: '18000',
        promoPrice: '15000',
        description: expect.stringContaining('chicharrón') as string,
      })
      for (const item of body.items) {
        expect(Object.keys(item).sort()).toEqual([
          'description',
          'endsOn',
          'id',
          'imageUrl',
          'kind',
          'mealService',
          'name',
          'originalPrice',
          'productId',
          'promoPrice',
          'restaurant',
          'startsOn',
        ])
      }
      const pereira = await http().get('/v1/promotions/current').query({ cityId: PEREIRA })
      expect((pereira.body as { total: number }).total).toBe(0)
    })

    it('la promoción ligada desaparece de la vitrina si el producto se agota', async () => {
      await sql('UPDATE product SET sold_out = true WHERE id = $1', [P(2)])
      try {
        const response = await http().get('/v1/promotions/current').query({ cityId: ARMENIA })
        expect((response.body as { total: number }).total).toBe(2)
      } finally {
        await sql('UPDATE product SET sold_out = false WHERE id = $1', [P(2)])
      }
    })

    it('máximo una promoción por producto', async () => {
      const response = await http()
        .post('/v1/restaurant/me/promotions')
        .set(auth('r1'))
        .send({ productId: P(2), name: 'Otra', promoPrice: 14000, startsOn: today, endsOn: today })
        .expect(409)
      expect((response.body as ErrorBody).code).toBe('PROMOTION_ALREADY_EXISTS')
    })

    it('valida RN-24: precio menor al habitual, fechas y datos heredados', async () => {
      const send = (body: Record<string, unknown>) =>
        http().post('/v1/restaurant/me/promotions').set(auth('r1')).send(body)
      const linked = {
        productId: P(1),
        name: 'Frijolada',
        promoPrice: 10000,
        startsOn: today,
        endsOn: today,
      }

      const tooExpensive = await send({ ...linked, promoPrice: 12000 }).expect(400)
      expect((tooExpensive.body as ErrorBody).code).toBe('INVALID_PROMOTION')
      const backwards = await send({
        ...linked,
        startsOn: '2027-01-02',
        endsOn: '2027-01-01',
      }).expect(400)
      expect((backwards.body as ErrorBody).details?.[0].field).toBe('endsOn')
      await send({ ...linked, originalPrice: 20000 }).expect(400)
      await send({ ...linked, startsOn: '2027-02-30' }).expect(400)
      await send({ ...linked, startsOn: '24/12/2026' }).expect(400)
      // Un producto agotado no se puede promocionar.
      const notPromotable = await send({ ...linked, productId: P(7) })
        .set(auth('r2'))
        .expect(409)
      expect((notPromotable.body as ErrorBody).code).toBe('PRODUCT_NOT_PROMOTABLE')
    })

    it('crea una promoción independiente y exige sus datos propios', async () => {
      const send = (body: Record<string, unknown>) =>
        http().post('/v1/restaurant/me/promotions').set(auth('r1')).send(body)
      const standalone = {
        name: 'Cena para dos',
        description: 'Dos cenas y postre',
        mealService: 'DINNER',
        originalPrice: 30000,
        promoPrice: 25000,
        startsOn: today,
        endsOn: today,
      }
      const missing = await send({
        name: 'Sin datos',
        promoPrice: 1000,
        startsOn: today,
        endsOn: today,
      }).expect(400)
      expect((missing.body as ErrorBody).details?.map((detail) => detail.field).sort()).toEqual([
        'description',
        'mealService',
        'originalPrice',
      ])
      const tooExpensive = await send({ ...standalone, promoPrice: 30000 }).expect(400)
      expect((tooExpensive.body as ErrorBody).code).toBe('INVALID_PROMOTION')

      const created = await send(standalone).expect(201)
      expect(created.body).toMatchObject({
        kind: 'STANDALONE',
        productId: null,
        originalPrice: '30000',
        promoPrice: '25000',
        mealService: 'DINNER',
        current: true,
      })
    })

    it('pausar la promoción devuelve el precio base; reactivarla lo vuelve a bajar', async () => {
      await http()
        .patch(`/v1/restaurant/me/promotions/${linkedId}`)
        .set(auth('r1'))
        .send({ active: false })
        .expect(200)
      const paused = await http()
        .get(`/v1/products/${P(2)}`)
        .expect(200)
      expect(paused.body).toMatchObject({ currentPrice: '18000', promotion: null })

      // La edición se valida contra lo guardado: el precio promocional sigue siendo < 18000.
      await http()
        .patch(`/v1/restaurant/me/promotions/${linkedId}`)
        .set(auth('r1'))
        .send({ promoPrice: 18000 })
        .expect(400)
      await http()
        .patch(`/v1/restaurant/me/promotions/${linkedId}`)
        .set(auth('r1'))
        .send({ active: true, promoPrice: 16000 })
        .expect(200)
      const active = await http()
        .get(`/v1/products/${P(2)}`)
        .expect(200)
      expect(active.body).toMatchObject({ currentPrice: '16000' })
    })

    it('una promoción vencida no rige el precio', async () => {
      await sql(
        `UPDATE promotion SET starts_on = '2026-01-01', ends_on = '2026-01-02' WHERE id = $1`,
        [linkedId],
      )
      const detail = await http()
        .get(`/v1/products/${P(2)}`)
        .expect(200)
      expect(detail.body).toMatchObject({ currentPrice: '18000', promotion: null })
      const own = await http().get(`/v1/restaurant/me/promotions/${linkedId}`).set(auth('r1'))
      expect(own.body).toMatchObject({ current: false })
    })
  })

  describe('Menú al gusto del restaurante', () => {
    it('crea, edita y desactiva una opción', async () => {
      const groups = (
        await http().get('/v1/menu-option-groups').query({ mealService: 'LUNCH' }).expect(200)
      ).body as Array<{ id: number; name: string }>
      const soup = groups.find((group) => group.name === 'Sopa')!

      const created = await http()
        .post('/v1/restaurant/me/custom-menu-options')
        .set(auth('r1'))
        .send({ optionGroupId: soup.id, name: 'Sopa de arroz', price: 4000 })
        .expect(201)
      const option = created.body as { id: string }
      expect(created.body).toMatchObject({
        name: 'Sopa de arroz',
        description: '',
        price: '4000',
        active: true,
        optionGroup: { id: soup.id, mealService: 'LUNCH', name: 'Sopa' },
      })
      const updated = await http()
        .patch(`/v1/restaurant/me/custom-menu-options/${option.id}`)
        .set(auth('r1'))
        .send({ active: false, price: 4500 })
        .expect(200)
      expect(updated.body).toMatchObject({ active: false, price: '4500' })
      const lunch = await http()
        .get('/v1/restaurant/me/custom-menu-options')
        .query({ mealService: 'LUNCH' })
        .set(auth('r1'))
      expect(
        (lunch.body as Array<{ optionGroup: { mealService: string } }>).every(
          (item) => item.optionGroup.mealService === 'LUNCH',
        ),
      ).toBe(true)
    })

    it('valida grupo, nombre y precio', async () => {
      const send = (body: Record<string, unknown>) =>
        http().post('/v1/restaurant/me/custom-menu-options').set(auth('r1')).send(body)
      const invalidGroup = await send({ optionGroupId: 9999, name: 'X', price: 1000 }).expect(400)
      expect((invalidGroup.body as ErrorBody).code).toBe('INVALID_OPTION_GROUP')
      const missing = await send({}).expect(400)
      expect((missing.body as ErrorBody).details?.map((detail) => detail.field).sort()).toEqual([
        'name',
        'optionGroupId',
        'price',
      ])
      await send({ optionGroupId: 1, name: 'X', price: 0 }).expect(400)
      await send({ optionGroupId: 1, name: ' ', price: 1000 }).expect(400)
    })
  })
})
