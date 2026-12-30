import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const R1 = demoId('r1')
// 2026-12-21 es lunes; 2026-12-22, martes; 2026-12-27, domingo (Bogotá, UTC-5).
const at = (local: string) => `${local}:00-05:00`

const PUBLIC_KEYS = [
  'active',
  'activeMealServices',
  'city',
  'description',
  'id',
  'imageUrl',
  'maxScheduleDays',
  'minNoticeMinutes',
  'name',
  'publicSector',
  'rating',
  'slug',
]

describe('Territorio, restaurantes y horarios (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  const tokens: Record<string, string> = {}

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)

  async function login(email: string): Promise<string> {
    const response = await http()
      .post('/v1/auth/login')
      .send({ email, password: DEMO_PASSWORD })
      .expect(200)
    return (response.body as { accessToken: string }).accessToken
  }

  const availability = (id: string, query: Record<string, string>) =>
    http().get(`/v1/restaurants/${id}/availability`).query(query)

  beforeAll(async () => {
    testApp = await createTestApp()
    app = testApp.app
    // Un solo hash real para todas las cuentas: el login debe poder verificarlo.
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    tokens.r1 = await login('restaurante@corrientazo.demo')
    tokens.r2 = await login('restaurante2@corrientazo.demo')
    tokens.customer = await login('cliente@corrientazo.demo')
    tokens.courier = await login('domiciliario@corrientazo.demo')
    tokens.admin = await login('admin@corrientazo.demo')
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('GET /v1/cities', () => {
    it('lista las ciudades activas sin autenticación', async () => {
      const response = await http().get('/v1/cities').expect(200)
      expect(response.body).toEqual([
        { id: expect.any(String), name: 'Armenia', department: 'Quindío' },
        { id: expect.any(String), name: 'Manizales', department: 'Caldas' },
        { id: expect.any(String), name: 'Pereira', department: 'Risaralda' },
      ])
    })

    it('omite las ciudades inactivas', async () => {
      await sql(`UPDATE city SET active = false WHERE name = 'Manizales'`)
      try {
        const response = await http().get('/v1/cities').expect(200)
        expect((response.body as Array<{ name: string }>).map((c) => c.name)).toEqual([
          'Armenia',
          'Pereira',
        ])
        // Sus restaurantes tampoco salen en el catálogo.
        const list = await http().get('/v1/restaurants').expect(200)
        expect(list.body.total).toBe(4)
      } finally {
        await sql(`UPDATE city SET active = true WHERE name = 'Manizales'`)
      }
    })
  })

  describe('GET /v1/restaurants', () => {
    it('lista los restaurantes activos, paginados y sin campos internos', async () => {
      const response = await http().get('/v1/restaurants').expect(200)
      expect(response.body).toMatchObject({ total: 6, limit: 20, offset: 0 })
      const items = response.body.items as Array<Record<string, unknown>>
      expect(items).toHaveLength(6)
      for (const item of items) {
        expect(Object.keys(item).sort()).toEqual(PUBLIC_KEYS)
        expect(Object.keys(item.city as object).sort()).toEqual(['department', 'id', 'name'])
      }
      const raw = JSON.stringify(response.body)
      expect(raw).not.toMatch(/operationalAddress|Cra\. 14 #12-31|latitude|longitude|commission/i)
      expect(raw).not.toMatch(/capacityPerSlot|owner/i)
    })

    it('filtra por ciudad y pagina con limit y offset', async () => {
      const cities = (await http().get('/v1/cities')).body as Array<{ id: string; name: string }>
      const armenia = cities.find((city) => city.name === 'Armenia')!
      const byCity = await http().get('/v1/restaurants').query({ cityId: armenia.id }).expect(200)
      expect(byCity.body.total).toBe(2)
      expect((byCity.body.items as Array<{ slug: string }>).map((r) => r.slug)).toEqual([
        'cocina-dona-maria',
        'fogon-abuela',
      ])

      const page = await http().get('/v1/restaurants').query({ limit: 2, offset: 4 }).expect(200)
      expect(page.body).toMatchObject({ total: 6, limit: 2, offset: 4 })
      expect(page.body.items).toHaveLength(2)
    })

    it('valida los parámetros de consulta', async () => {
      const bad = await http()
        .get('/v1/restaurants')
        .query({ cityId: 'armenia', limit: 101 })
        .expect(400)
      expect(bad.body.code).toBe('VALIDATION_ERROR')
      expect(bad.body.details).toEqual(
        expect.arrayContaining([
          { field: 'cityId', messages: ['cityId debe ser un identificador válido.'] },
          { field: 'limit', messages: ['limit no puede ser mayor que 100.'] },
        ]),
      )
    })

    it('un restaurante suspendido no sale en el listado, pero su página indica que está cerrado', async () => {
      await sql(`UPDATE restaurant SET active = false WHERE slug = 'fogon-abuela'`)
      try {
        const list = await http().get('/v1/restaurants').expect(200)
        expect(list.body.total).toBe(5)
        const detail = await http().get('/v1/restaurants/fogon-abuela').expect(200)
        expect(detail.body).toMatchObject({ slug: 'fogon-abuela', active: false })
        const closed = await availability(demoId('r2'), {
          mealServices: 'LUNCH',
          at: at('2026-12-21T12:00'),
        }).expect(200)
        expect(closed.body).toMatchObject({
          ok: false,
          reason: 'RESTAURANT_INACTIVE',
          message: 'El restaurante está cerrado en este momento.',
        })
      } finally {
        await sql(`UPDATE restaurant SET active = true WHERE slug = 'fogon-abuela'`)
      }
    })
  })

  describe('GET /v1/restaurants/:slug', () => {
    it('devuelve el detalle público', async () => {
      const response = await http().get('/v1/restaurants/cocina-dona-maria').expect(200)
      expect(Object.keys(response.body as object).sort()).toEqual(PUBLIC_KEYS)
      expect(response.body).toMatchObject({
        id: R1,
        name: 'Cocina de Doña María',
        publicSector: 'La Castellana',
        city: { name: 'Armenia', department: 'Quindío' },
        minNoticeMinutes: 35,
        maxScheduleDays: 7,
        // Sin reseñas todavía: el frontend muestra "Nuevo".
        rating: { foodRatingAvg: null, deliveryRatingAvg: null, reviewCount: 0 },
        activeMealServices: ['BREAKFAST', 'LUNCH', 'DINNER'],
      })
    })

    it('responde 404 si no existe', async () => {
      const response = await http().get('/v1/restaurants/no-existe').expect(404)
      expect(response.body).toEqual({
        statusCode: 404,
        code: 'RESTAURANT_NOT_FOUND',
        message: 'Restaurante no encontrado.',
      })
    })
  })

  describe('GET /v1/restaurants/:id/availability', () => {
    it.each([
      [
        'dentro de la franja',
        'LUNCH',
        '2026-12-21T12:00',
        { ok: true, reason: 'AVAILABLE', message: 'Horario compatible' },
      ],
      ['al inicio exacto', 'LUNCH', '2026-12-21T11:00', { ok: true }],
      ['al final exacto (inclusivo)', 'LUNCH', '2026-12-21T16:30', { ok: true }],
      [
        'un minuto después del cierre',
        'LUNCH',
        '2026-12-21T16:31',
        {
          ok: false,
          reason: 'OUT_OF_HOURS',
          mealService: 'LUNCH',
          message: 'Fuera de horario: almuerzos disponibles de 11:00 a 16:30.',
        },
      ],
      [
        'un día sin el servicio',
        'BREAKFAST',
        '2026-12-27T08:00',
        {
          ok: false,
          reason: 'DAY_NOT_OFFERED',
          message: 'El restaurante no ofrece desayunos el día seleccionado.',
        },
      ],
      ['varios servicios separados por comas', 'BREAKFAST,LUNCH', '2026-12-21T11:00', { ok: true }],
    ])('%s', async (_case, mealServices, local, expected) => {
      const response = await availability(R1, { mealServices, at: at(local) }).expect(200)
      expect(response.body).toMatchObject({
        ...expected,
        evaluatedAt: new Date(at(local)).toISOString(),
      })
    })

    it('sin `at` evalúa el momento actual', async () => {
      const before = Date.now()
      const response = await availability(R1, { mealServices: 'LUNCH' }).expect(200)
      expect(Date.parse(response.body.evaluatedAt as string)).toBeGreaterThanOrEqual(before - 1000)
    })

    it('valida los parámetros y el restaurante', async () => {
      const invalidAt = await availability(R1, { mealServices: 'LUNCH', at: 'mañana' }).expect(400)
      expect(invalidAt.body.details).toEqual([
        { field: 'at', messages: ['Selecciona una fecha y una hora válidas.'] },
      ])
      const noService = await availability(R1, {}).expect(400)
      expect(noService.body.code).toBe('VALIDATION_ERROR')
      await availability(R1, { mealServices: 'ONCES' }).expect(400)
      await availability('no-es-uuid', { mealServices: 'LUNCH' }).expect(404)
      const unknown = await availability(demoId('r-inexistente'), { mealServices: 'LUNCH' }).expect(
        404,
      )
      expect(unknown.body.code).toBe('RESTAURANT_NOT_FOUND')
    })
  })

  describe('/v1/restaurant/me: autorización', () => {
    it('exige sesión', async () => {
      await http().get('/v1/restaurant/me').expect(401)
    })

    it.each(['customer', 'courier', 'admin'])('el rol %s recibe 403', async (who) => {
      for (const path of ['/v1/restaurant/me', '/v1/restaurant/me/services']) {
        const response = await http().get(path).auth(tokens[who], { type: 'bearer' }).expect(403)
        expect(response.body.code).toBe('FORBIDDEN')
      }
      await http()
        .patch('/v1/restaurant/me')
        .auth(tokens[who], { type: 'bearer' })
        .send({ minNoticeMinutes: 1 })
        .expect(403)
    })

    it('cada restaurante ve solo el suyo, con los datos privados', async () => {
      const r1 = await http()
        .get('/v1/restaurant/me')
        .auth(tokens.r1, { type: 'bearer' })
        .expect(200)
      expect(r1.body).toMatchObject({
        id: R1,
        slug: 'cocina-dona-maria',
        operationalAddress: 'Cra. 14 #12-31, Armenia',
        latitude: '4.533900',
        longitude: '-75.681100',
        capacityPerSlot: 18,
        serviceCommissionPct: '15.00',
      })
      const r2 = await http()
        .get('/v1/restaurant/me')
        .auth(tokens.r2, { type: 'bearer' })
        .expect(200)
      expect(r2.body.slug).toBe('fogon-abuela')
    })

    it('un usuario RESTAURANT sin restaurante recibe 404', async () => {
      await sql(
        `INSERT INTO app_user (email, password_hash, full_name, role)
         SELECT 'sin.restaurante@example.com', password_hash, 'Sin Restaurante', 'RESTAURANT'
         FROM app_user WHERE email = 'restaurante@corrientazo.demo'`,
      )
      const token = await login('sin.restaurante@example.com')
      const response = await http()
        .get('/v1/restaurant/me')
        .auth(token, { type: 'bearer' })
        .expect(404)
      expect(response.body).toEqual({
        statusCode: 404,
        code: 'RESTAURANT_PROFILE_NOT_FOUND',
        message: 'Tu cuenta aún no tiene un restaurante asociado.',
      })
      await http()
        .put('/v1/restaurant/me/services')
        .auth(token, { type: 'bearer' })
        .send({ services: [{ mealService: 'LUNCH', active: false, schedules: [] }] })
        .expect(404)
    })
  })

  describe('PATCH /v1/restaurant/me', () => {
    it('actualiza las reglas de programación solo del restaurante propio', async () => {
      const response = await http()
        .patch('/v1/restaurant/me')
        .auth(tokens.r2, { type: 'bearer' })
        .send({ minNoticeMinutes: 50, maxScheduleDays: 3, capacityPerSlot: null })
        .expect(200)
      expect(response.body).toMatchObject({
        slug: 'fogon-abuela',
        minNoticeMinutes: 50,
        maxScheduleDays: 3,
        capacityPerSlot: null,
      })
      const r1 = await http()
        .get('/v1/restaurant/me')
        .auth(tokens.r1, { type: 'bearer' })
        .expect(200)
      expect(r1.body).toMatchObject({
        minNoticeMinutes: 35,
        maxScheduleDays: 7,
        capacityPerSlot: 18,
      })
      const publicView = await http().get('/v1/restaurants/fogon-abuela').expect(200)
      expect(publicView.body).toMatchObject({ minNoticeMinutes: 50, maxScheduleDays: 3 })
    })

    it.each([
      // Nombre, descripción, imagen y ubicación sí son editables (catalog-gaps.e2e-spec.ts).
      ['serviceCommissionPct', '0.00'],
      ['slug', 'otro-slug'],
      ['cityId', demoId('u-rest2')],
      ['active', true],
      ['ownerUserId', demoId('u-rest2')],
    ])('no permite cambiar %s', async (field, value) => {
      const response = await http()
        .patch('/v1/restaurant/me')
        .auth(tokens.r1, { type: 'bearer' })
        .send({ [field]: value })
        .expect(400)
      expect(response.body.details).toEqual([
        { field, messages: [`El campo ${field} no está permitido.`] },
      ])
      const [row] = await sql<Array<{ service_commission_pct: string; name: string }>>(
        'SELECT service_commission_pct, name FROM restaurant WHERE id = $1',
        [R1],
      )
      expect(row).toEqual({ service_commission_pct: '15.00', name: 'Cocina de Doña María' })
    })

    it('valida los rangos con mensajes en español', async () => {
      const response = await http()
        .patch('/v1/restaurant/me')
        .auth(tokens.r1, { type: 'bearer' })
        .send({ minNoticeMinutes: -1, maxScheduleDays: 31, capacityPerSlot: 0 })
        .expect(400)
      expect(response.body.details).toEqual(
        expect.arrayContaining([
          {
            field: 'minNoticeMinutes',
            messages: ['La anticipación mínima no puede ser negativa.'],
          },
          {
            field: 'maxScheduleDays',
            messages: ['El máximo programable debe estar entre 1 y 30 días.'],
          },
          { field: 'capacityPerSlot', messages: ['La capacidad por franja debe ser mayor que 0.'] },
        ]),
      )
      await http()
        .patch('/v1/restaurant/me')
        .auth(tokens.r1, { type: 'bearer' })
        .send({ minNoticeMinutes: null })
        .expect(400)
    })
  })

  describe('GET y PUT /v1/restaurant/me/services', () => {
    const put = (token: string, services: unknown[]) =>
      http().put('/v1/restaurant/me/services').auth(token, { type: 'bearer' }).send({ services })

    it('devuelve los tres servicios con sus franjas por día', async () => {
      const response = await http()
        .get('/v1/restaurant/me/services')
        .auth(tokens.r1, { type: 'bearer' })
        .expect(200)
      const services = response.body.services as Array<{
        mealService: string
        active: boolean
        schedules: Array<{ weekday: number; opensAt: string; closesAt: string }>
      }>
      expect(services.map((s) => s.mealService)).toEqual(['BREAKFAST', 'LUNCH', 'DINNER'])
      const lunch = services.find((s) => s.mealService === 'LUNCH')!
      expect(lunch.active).toBe(true)
      expect(lunch.schedules.map((s) => s.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6])
      expect(lunch.schedules[0]).toEqual({ weekday: 0, opensAt: '11:00', closesAt: '16:30' })
    })

    it('guarda horas distintas por día (decisión 7) y la disponibilidad las usa', async () => {
      const response = await put(tokens.r2, [
        {
          mealService: 'LUNCH',
          active: true,
          schedules: [
            { weekday: 1, opensAt: '11:00', closesAt: '15:00' },
            { weekday: 2, opensAt: '12:00', closesAt: '16:00' },
          ],
        },
        { mealService: 'DINNER', active: false, schedules: [] },
      ]).expect(200)
      const services = response.body.services as Array<{
        mealService: string
        active: boolean
        schedules: unknown[]
      }>
      expect(services.find((s) => s.mealService === 'LUNCH')).toEqual({
        mealService: 'LUNCH',
        active: true,
        schedules: [
          { weekday: 1, opensAt: '11:00', closesAt: '15:00' },
          { weekday: 2, opensAt: '12:00', closesAt: '16:00' },
        ],
      })
      expect(services.find((s) => s.mealService === 'DINNER')).toEqual({
        mealService: 'DINNER',
        active: false,
        schedules: [],
      })
      // El desayuno no se envió: no cambia.
      expect(services.find((s) => s.mealService === 'BREAKFAST')).toMatchObject({ active: true })

      const r2 = demoId('r2')
      const tuesday = await availability(r2, { mealServices: 'LUNCH', at: at('2026-12-22T11:30') })
      expect(tuesday.body).toMatchObject({
        reason: 'OUT_OF_HOURS',
        message: 'Fuera de horario: almuerzos disponibles de 12:00 a 16:00.',
      })
      const monday = await availability(r2, { mealServices: 'LUNCH', at: at('2026-12-21T11:30') })
      expect(monday.body.ok).toBe(true)
      const sunday = await availability(r2, { mealServices: 'LUNCH', at: at('2026-12-27T12:00') })
      expect(sunday.body.reason).toBe('DAY_NOT_OFFERED')
      const dinner = await availability(r2, { mealServices: 'DINNER', at: at('2026-12-21T19:00') })
      expect(dinner.body).toMatchObject({
        reason: 'SERVICE_INACTIVE',
        message: 'El restaurante no está despachando cenas en este momento.',
      })

      // Los horarios del otro restaurante no cambian.
      const r1 = await availability(R1, { mealServices: 'LUNCH', at: at('2026-12-27T12:00') })
      expect(r1.body.ok).toBe(true)
    })

    it.each([
      [
        'un servicio activo sin días',
        [{ mealService: 'LUNCH', active: true, schedules: [] }],
        [
          {
            field: 'services.0.schedules',
            messages: ['Un servicio activo necesita al menos un día.'],
          },
        ],
      ],
      [
        'una hora final que no es posterior a la inicial',
        [
          {
            mealService: 'LUNCH',
            active: true,
            schedules: [{ weekday: 1, opensAt: '15:00', closesAt: '15:00' }],
          },
        ],
        [
          {
            field: 'services.0.schedules.0.closesAt',
            messages: ['La hora final debe ser posterior a la inicial.'],
          },
        ],
      ],
      [
        'un día repetido',
        [
          {
            mealService: 'LUNCH',
            active: true,
            schedules: [
              { weekday: 1, opensAt: '11:00', closesAt: '15:00' },
              { weekday: 1, opensAt: '16:00', closesAt: '18:00' },
            ],
          },
        ],
        [
          {
            field: 'services.0.schedules.1.weekday',
            messages: ['Solo puede haber una franja por día.'],
          },
        ],
      ],
      [
        'un servicio repetido',
        [
          { mealService: 'LUNCH', active: false, schedules: [] },
          { mealService: 'LUNCH', active: false, schedules: [] },
        ],
        [{ field: 'services.1.mealService', messages: ['El servicio está repetido.'] }],
      ],
    ])('rechaza %s sin cambiar nada', async (_case, services, details) => {
      const before = await http()
        .get('/v1/restaurant/me/services')
        .auth(tokens.r1, { type: 'bearer' })
      const response = await put(tokens.r1, services).expect(400)
      expect(response.body).toEqual({
        statusCode: 400,
        code: 'INVALID_SCHEDULE',
        message: 'Cada servicio activo necesita días y una hora final posterior a la inicial.',
        details,
      })
      const after = await http()
        .get('/v1/restaurant/me/services')
        .auth(tokens.r1, { type: 'bearer' })
      expect(after.body).toEqual(before.body)
    })

    it('valida el formato de horas, días y servicios', async () => {
      const response = await put(tokens.r1, [
        {
          mealService: 'ONCES',
          active: 'sí',
          schedules: [{ weekday: 7, opensAt: '25:00', closesAt: '9:00' }],
        },
      ]).expect(400)
      expect(response.body.code).toBe('VALIDATION_ERROR')
      const fields = (response.body.details as Array<{ field: string }>).map((d) => d.field).sort()
      expect(fields).toEqual([
        'services.0.active',
        'services.0.mealService',
        'services.0.schedules.0.closesAt',
        'services.0.schedules.0.opensAt',
        'services.0.schedules.0.weekday',
      ])
      await put(tokens.r1, []).expect(400)
    })

    it('dos guardados simultáneos se serializan y dejan un estado coherente', async () => {
      const variant = (closesAt: string) => [
        {
          mealService: 'BREAKFAST',
          active: true,
          schedules: [1, 2, 3].map((weekday) => ({ weekday, opensAt: '06:00', closesAt })),
        },
      ]
      const results = await Promise.all([
        put(tokens.r1, variant('10:00')),
        put(tokens.r1, variant('10:30')),
      ])
      expect(results.map((r) => r.status)).toEqual([200, 200])
      const rows = await sql<Array<{ closes_at: string }>>(
        `SELECT DISTINCT s.closes_at::text FROM service_schedule s
         JOIN restaurant_service rs ON rs.id = s.restaurant_service_id
         WHERE rs.restaurant_id = $1 AND rs.meal_service = 'BREAKFAST'`,
        [R1],
      )
      expect(rows).toHaveLength(1)
      const [{ count }] = await sql<Array<{ count: string }>>(
        `SELECT count(*) FROM service_schedule s JOIN restaurant_service rs ON rs.id = s.restaurant_service_id
         WHERE rs.restaurant_id = $1 AND rs.meal_service = 'BREAKFAST'`,
        [R1],
      )
      expect(Number(count)).toBe(3)
    })
  })
})
