import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { orderFlow } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const R1 = demoId('r1')
const R2 = demoId('r2')
/** 512 bytes con la firma de un JPEG: el API revisa el contenido real, no solo el tipo. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(508, 3)])

interface Upload {
  key: string
  uploadUrl: string
  method: string
  headers: Record<string, string>
  expiresAt: string
}
interface MenuGroup {
  group: { id: number; mealService: string; name: string; sortOrder: number }
  options: Array<{ id: string; name: string; description: string; price: string }>
}
interface Page<T> {
  items: T[]
  total: number
}

/** Huecos que encontró la integración del frontend (Fase 9). */
describe('Catálogo y perfil del restaurante (e2e, MinIO real)', () => {
  let testApp: TestApp
  let flow: ReturnType<typeof orderFlow>
  const http = () => flow.http()
  const auth = (who: Parameters<typeof flow.auth>[0]) => flow.auth(who)

  const requestUpload = (who: Parameters<typeof flow.auth>[0], body: object) =>
    http().post('/v1/restaurant/me/images/uploads').set(auth(who)).send(body)
  async function uploadedImage(
    target: string,
    who: Parameters<typeof flow.auth>[0] = 'restaurant',
  ) {
    const response = await requestUpload(who, {
      target,
      contentType: 'image/jpeg',
      sizeBytes: JPEG.length,
    })
    expect(response.status).toBe(201)
    const upload = response.body as Upload
    const put = await fetch(upload.uploadUrl, {
      method: 'PUT',
      headers: upload.headers,
      body: new Uint8Array(JPEG),
    })
    expect(put.status).toBe(200)
    return upload.key
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    flow = orderFlow(testApp)
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    await flow.loginAll()
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('menú al gusto público', () => {
    it('agrupa las opciones activas con precio y sirven para agregar un CUSTOM_MEAL', async () => {
      await flow.sql(
        `UPDATE custom_menu_option SET active = false
         WHERE restaurant_id = $1 AND name = 'Maduro'`,
        [R1],
      )
      const response = await http()
        .get(`/v1/restaurants/${R1}/custom-menu-options?mealService=LUNCH`)
        .expect(200)
      const groups = response.body as MenuGroup[]
      expect(groups.map((g) => g.group.name)).toEqual([
        'Base',
        'Proteína',
        'Acompañamiento',
        'Bebida',
      ])
      expect(groups.every((g) => g.group.mealService === 'LUNCH')).toBe(true)
      expect(groups[1].options.map((o) => o.name)).toEqual(['Carne molida', 'Pollo guisado'])
      expect(Object.keys(groups[1].options[0]).sort()).toEqual([
        'description',
        'id',
        'name',
        'price',
      ])
      // La opción desactivada no sale.
      expect(groups.flatMap((g) => g.options.map((o) => o.name))).not.toContain('Maduro')

      const optionIds = [groups[0].options[0].id, groups[1].options[1].id]
      const cart = await http()
        .post('/v1/cart/items')
        .set(auth('laura'))
        .send({ type: 'CUSTOM_MEAL', restaurantId: R1, mealService: 'LUNCH', optionIds })
        .expect(201)
      const item = (cart.body as { items: Array<{ type: string; unitPrice: string }> }).items[0]
      expect(item.type).toBe('CUSTOM_MEAL')
      // Arroz blanco 3000 + Pollo guisado 8500.
      expect(item.unitPrice).toBe('11500')
    })

    it('sin servicio, trae los grupos de desayuno, almuerzo y cena en ese orden', async () => {
      const groups = (await http().get(`/v1/restaurants/${R1}/custom-menu-options`).expect(200))
        .body as MenuGroup[]
      const services = groups.map((g) => g.group.mealService)
      expect(services.indexOf('BREAKFAST')).toBe(0)
      expect(services.lastIndexOf('BREAKFAST')).toBeLessThan(services.indexOf('LUNCH'))
      expect(services.lastIndexOf('LUNCH')).toBeLessThan(services.indexOf('DINNER'))
    })

    it('solo trae los servicios que el restaurante tiene activos (D-29)', async () => {
      await flow.sql(
        `UPDATE restaurant_service SET active = false
         WHERE restaurant_id = $1 AND meal_service = 'BREAKFAST'`,
        [R1],
      )
      try {
        const groups = (await http().get(`/v1/restaurants/${R1}/custom-menu-options`).expect(200))
          .body as MenuGroup[]
        expect(groups.length).toBeGreaterThan(0)
        expect(groups.map((g) => g.group.mealService)).not.toContain('BREAKFAST')
        expect(
          (
            await http()
              .get(`/v1/restaurants/${R1}/custom-menu-options?mealService=BREAKFAST`)
              .expect(200)
          ).body,
        ).toEqual([])
        const restaurants = (await http().get('/v1/restaurants?limit=100').expect(200)).body as {
          items: Array<{ id: string; activeMealServices: string[] }>
        }
        expect(restaurants.items.find((r) => r.id === R1)?.activeMealServices).toEqual([
          'LUNCH',
          'DINNER',
        ])
      } finally {
        await flow.sql(
          `UPDATE restaurant_service SET active = true
           WHERE restaurant_id = $1 AND meal_service = 'BREAKFAST'`,
          [R1],
        )
      }
    })

    it('rechaza una imagen cuyo contenido no es el del tipo declarado', async () => {
      const response = await requestUpload('restaurant', {
        target: 'RESTAURANT',
        contentType: 'image/jpeg',
        sizeBytes: 20,
      }).expect(201)
      const upload = response.body as Upload
      const put = await fetch(upload.uploadUrl, {
        method: 'PUT',
        headers: upload.headers,
        body: new Uint8Array(Buffer.from('no soy un JPEG real.')),
      })
      expect(put.status).toBe(200)
      const update = await http()
        .patch('/v1/restaurant/me')
        .set(auth('restaurant'))
        .send({ imageUrl: upload.key })
        .expect(422)
      expect(update.body).toMatchObject({
        code: 'INVALID_IMAGE',
        details: { reason: 'INVALID_CONTENT' },
      })
    })

    it('restaurante inexistente, mal formado o suspendido: 404 RESTAURANT_NOT_FOUND', async () => {
      for (const id of ['no-es-uuid', '00000000-0000-4000-8000-000000000000']) {
        const response = await http().get(`/v1/restaurants/${id}/custom-menu-options`).expect(404)
        expect((response.body as { code: string }).code).toBe('RESTAURANT_NOT_FOUND')
      }
      await flow.sql('UPDATE restaurant SET active = false WHERE id = $1', [R2])
      await http().get(`/v1/restaurants/${R2}/custom-menu-options`).expect(404)
      await flow.sql('UPDATE restaurant SET active = true WHERE id = $1', [R2])
      // Un restaurante sin opciones responde una lista vacía.
      expect(
        (await http().get(`/v1/restaurants/${R2}/custom-menu-options`).expect(200)).body,
      ).toEqual([])
    })
  })

  describe('productos por restaurante', () => {
    it('filtra por restaurantId y se combina con los demás filtros', async () => {
      const all = (await http().get(`/v1/products?restaurantId=${R1}&limit=100`).expect(200))
        .body as Page<{ restaurant: { id: string }; mealService: string }>
      expect(all.total).toBeGreaterThan(0)
      expect(all.items.every((p) => p.restaurant.id === R1)).toBe(true)
      const lunch = (
        await http().get(`/v1/products?restaurantId=${R1}&mealService=LUNCH&limit=100`).expect(200)
      ).body as Page<{ restaurant: { id: string }; mealService: string }>
      expect(lunch.total).toBeLessThan(all.total)
      expect(lunch.items.every((p) => p.restaurant.id === R1 && p.mealService === 'LUNCH')).toBe(
        true,
      )
    })

    it('respeta la visibilidad pública: restaurante suspendido, sin resultados', async () => {
      await flow.sql('UPDATE restaurant SET active = false WHERE id = $1', [R2])
      const page = (await http().get(`/v1/products?restaurantId=${R2}`).expect(200))
        .body as Page<unknown>
      expect(page.total).toBe(0)
      await flow.sql('UPDATE restaurant SET active = true WHERE id = $1', [R2])
      const response = await http().get('/v1/products?restaurantId=abc').expect(400)
      expect((response.body as { code: string }).code).toBe('VALIDATION_ERROR')
    })
  })

  describe('perfil del restaurante', () => {
    it('edita nombre, descripción, sector, dirección y coordenadas sin cambiar el slug', async () => {
      const response = await http()
        .patch('/v1/restaurant/me')
        .set(auth('restaurant'))
        .send({
          name: 'Cocina de Doña María Renovada',
          description: 'Comida casera.',
          publicSector: 'La Castellana Norte',
          operationalAddress: 'Cra. 14 #12-35',
          latitude: 4.5341,
          longitude: -75.6812,
          maxScheduleDays: 5,
        })
        .expect(200)
      expect(response.body).toMatchObject({
        name: 'Cocina de Doña María Renovada',
        slug: 'cocina-dona-maria',
        description: 'Comida casera.',
        publicSector: 'La Castellana Norte',
        operationalAddress: 'Cra. 14 #12-35',
        latitude: '4.534100',
        longitude: '-75.681200',
        maxScheduleDays: 5,
      })
      await http().get('/v1/restaurants/cocina-dona-maria').expect(200)
    })

    it('rechaza los campos del admin y las coordenadas incompletas', async () => {
      for (const body of [
        { slug: 'otro' },
        { cityId: demoId('c-armenia') },
        { serviceCommissionPct: 1 },
        { active: false },
        { latitude: 4.5 },
        { name: 'ab' },
      ]) {
        const response = await http().patch('/v1/restaurant/me').set(auth('restaurant')).send(body)
        expect([response.status, (response.body as { code: string }).code]).toEqual([
          400,
          'VALIDATION_ERROR',
        ])
      }
      await http()
        .patch('/v1/restaurant/me')
        .set(auth('camila'))
        .send({ name: 'Nombre' })
        .expect(403)
    })
  })

  describe('imágenes', () => {
    it('sube la imagen del restaurante al bucket y la lectura devuelve una URL firmada', async () => {
      const key = await uploadedImage('RESTAURANT')
      expect(key).toMatch(new RegExp(`^restaurants/${R1}/restaurant/[0-9a-f-]{36}\\.jpg$`))
      const profile = (
        await http()
          .patch('/v1/restaurant/me')
          .set(auth('restaurant'))
          .send({ imageUrl: key })
          .expect(200)
      ).body as { imageUrl: string }
      expect(profile.imageUrl).toMatch(/^http.*X-Amz-Signature=/)
      const image = await fetch(profile.imageUrl)
      expect(image.status).toBe(200)
      expect(Buffer.from(await image.arrayBuffer()).equals(JPEG)).toBe(true)

      const [row] = await flow.sql<Array<{ image_url: string }>>(
        'SELECT image_url FROM restaurant WHERE id = $1',
        [R1],
      )
      expect(row.image_url).toBe(key)
      const publicView = (await http().get('/v1/restaurants/cocina-dona-maria').expect(200))
        .body as {
        imageUrl: string
      }
      expect((await fetch(publicView.imageUrl)).status).toBe(200)
    })

    it('la imagen de un producto subida al bucket sale firmada en el catálogo y en el carrito', async () => {
      const key = await uploadedImage('PRODUCT')
      const product = demoId('p1')
      await http()
        .patch(`/v1/restaurant/me/products/${product}`)
        .set(auth('restaurant'))
        .send({ imageUrl: key })
        .expect(200)
      const detail = (await http().get(`/v1/products/${product}`).expect(200)).body as {
        imageUrl: string
      }
      expect((await fetch(detail.imageUrl)).status).toBe(200)
      const cart = await http()
        .post('/v1/cart/items')
        .set(auth('laura'))
        .send({ type: 'PRODUCT', productId: product })
        .expect(201)
      const line = (cart.body as { items: Array<{ type: string; imageUrl: string }> }).items.find(
        (item) => item.type === 'PRODUCT',
      )!
      expect(line.imageUrl).toMatch(/X-Amz-Signature=/)
    })

    it('la promoción independiente acepta una imagen subida; las URL externas siguen igual', async () => {
      const key = await uploadedImage('PROMOTION')
      const own = (
        await http().get('/v1/restaurant/me/promotions').set(auth('restaurant')).expect(200)
      ).body as Page<{ id: string; productId: string | null }>
      const standalone = own.items.find((p) => p.productId === null)!
      const updated = (
        await http()
          .patch(`/v1/restaurant/me/promotions/${standalone.id}`)
          .set(auth('restaurant'))
          .send({ imageUrl: key })
          .expect(200)
      ).body as { imageUrl: string }
      expect((await fetch(updated.imageUrl)).status).toBe(200)
      const external = 'https://images.unsplash.com/photo-1?w=800'
      const back = (
        await http()
          .patch(`/v1/restaurant/me/promotions/${standalone.id}`)
          .set(auth('restaurant'))
          .send({ imageUrl: external })
          .expect(200)
      ).body as { imageUrl: string }
      expect(back.imageUrl).toBe(external)
    })

    it('rechaza claves de otro restaurante, sin subir o inventadas', async () => {
      const foreign = await uploadedImage('RESTAURANT', 'restaurant2')
      const notOwned = await http()
        .patch('/v1/restaurant/me')
        .set(auth('restaurant'))
        .send({ imageUrl: foreign })
        .expect(422)
      expect(notOwned.body).toMatchObject({
        code: 'INVALID_IMAGE',
        details: { reason: 'NOT_OWNED' },
      })

      const pending = (
        await requestUpload('restaurant', {
          target: 'RESTAURANT',
          contentType: 'image/png',
          sizeBytes: 10,
        }).expect(201)
      ).body as Upload
      const notUploaded = await http()
        .patch('/v1/restaurant/me')
        .set(auth('restaurant'))
        .send({ imageUrl: pending.key })
        .expect(422)
      expect(notUploaded.body).toMatchObject({ details: { reason: 'NOT_UPLOADED' } })

      for (const imageUrl of ['reviews/x/y.jpg', 'ftp://ejemplo.com/a.jpg', '../../etc/passwd']) {
        await http()
          .patch('/v1/restaurant/me')
          .set(auth('restaurant'))
          .send({ imageUrl })
          .expect(400)
      }
    })

    it('la URL de subida valida tipo, tamaño y rol', async () => {
      for (const body of [
        { target: 'RESTAURANT', contentType: 'image/gif', sizeBytes: 10 },
        { target: 'RESTAURANT', contentType: 'image/png', sizeBytes: 9 * 1024 * 1024 },
        { target: 'OTRO', contentType: 'image/png', sizeBytes: 10 },
      ]) {
        await requestUpload('restaurant', body).expect(400)
      }
      await requestUpload('camila', {
        target: 'RESTAURANT',
        contentType: 'image/png',
        sizeBytes: 10,
      }).expect(403)
    })
  })
})
