import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { eventually, orderFlow, P } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

const R1 = demoId('r1')

interface ErrorBody {
  code: string
  details?: unknown
}
interface Upload {
  key: string
  uploadUrl: string
  method: string
  headers: Record<string, string>
  expiresAt: string
}
interface ReviewBody {
  id: string
  foodRating: number
  deliveryRating: number
  comment: string
  recommendations: string | null
  photos: Array<{ url: string; contentType: string }>
  reviewerName: string
  response: { text: string; respondedAt: string } | null
  orderId?: string
  hidden?: boolean
  reportedAt?: string | null
  moderatedAt?: string | null
  customerName?: string
  orderNumber?: string
}
interface Page<T> {
  items: T[]
  total: number
}
interface Rating {
  foodRatingAvg: number | null
  deliveryRatingAvg: number | null
  reviewCount: number
}

/** 256 bytes con la firma de un PNG: el API revisa el contenido real, no solo el tipo. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(248, 7),
])

describe('Reseñas con fotos (e2e, MinIO real)', () => {
  let testApp: TestApp
  let flow: ReturnType<typeof orderFlow>
  let delivered: Awaited<ReturnType<typeof flow.deliveredOrder>>
  let reviewId: string

  const http = () => flow.http()
  const auth = (who: Parameters<typeof flow.auth>[0]) => flow.auth(who)
  const requestUpload = (who: Parameters<typeof flow.auth>[0], body: object) =>
    http().post('/v1/reviews/photo-uploads').set(auth(who)).send(body)
  const put = (upload: Upload, body: Buffer, headers = upload.headers) =>
    fetch(upload.uploadUrl, { method: 'PUT', headers, body: new Uint8Array(body) })
  async function uploadedPhoto(who: Parameters<typeof flow.auth>[0] = 'camila', body = PNG) {
    const response = await requestUpload(who, { contentType: 'image/png', sizeBytes: body.length })
    expect(response.status).toBe(201)
    const upload = response.body as Upload
    expect((await put(upload, body)).status).toBe(200)
    return upload.key
  }
  const createReview = (
    orderId: string,
    body: object,
    who: Parameters<typeof flow.auth>[0] = 'camila',
  ) => http().post(`/v1/orders/${orderId}/review`).set(auth(who)).send(body)
  const valid = { foodRating: 5, deliveryRating: 4, comment: 'Llegó caliente y completo.' }
  const restaurantRating = async () =>
    ((await http().get('/v1/restaurants/cocina-dona-maria').expect(200)).body as { rating: Rating })
      .rating
  const publicReviews = async () =>
    (await http().get(`/v1/restaurants/${R1}/reviews`).expect(200)).body as Page<ReviewBody>

  beforeAll(async () => {
    testApp = await createTestApp()
    flow = orderFlow(testApp)
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    await flow.loginAll()
    delivered = await flow.deliveredOrder()
  })

  beforeEach(async () => {
    await flow.sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [[P(1), P(5)]])
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('URL firmada de subida', () => {
    it('solo el cliente; tipo y tamaño validados', async () => {
      await requestUpload('restaurant', { contentType: 'image/png', sizeBytes: 10 }).expect(403)
      const type = await requestUpload('camila', { contentType: 'image/gif', sizeBytes: 10 })
      expect([type.status, (type.body as ErrorBody).code]).toEqual([400, 'VALIDATION_ERROR'])
      await requestUpload('camila', {
        contentType: 'image/png',
        sizeBytes: 8 * 1024 * 1024 + 1,
      }).expect(400)
      await requestUpload('camila', { contentType: 'image/png', sizeBytes: 0 }).expect(400)
    })

    it('el almacenamiento solo acepta el tipo y el tamaño firmados', async () => {
      const response = await requestUpload('camila', {
        contentType: 'image/png',
        sizeBytes: PNG.length,
      })
      const upload = response.body as Upload
      expect(upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } })
      expect(upload.key).toMatch(/^reviews\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/)
      const otherType = await put(upload, PNG, { ...upload.headers, 'Content-Type': 'text/html' })
      expect(otherType.status).toBe(403)
      const bigger = await put(upload, Buffer.alloc(PNG.length + 10, 1), {
        'Content-Type': 'image/png',
      })
      expect(bigger.status).not.toBe(200)
      expect((await put(upload, PNG)).status).toBe(200)
    })
  })

  describe('crear', () => {
    it('reseña con foto: queda guardada y la foto se lee con una URL firmada', async () => {
      const key = await uploadedPhoto()
      const response = await createReview(delivered.id, {
        ...valid,
        comment: '  Llegó caliente y completo.  ',
        recommendations: '',
        photoKeys: [key],
      }).expect(201)
      const review = response.body as ReviewBody
      reviewId = review.id
      expect(review).toMatchObject({
        orderId: delivered.id,
        foodRating: 5,
        deliveryRating: 4,
        comment: 'Llegó caliente y completo.',
        recommendations: null,
        reviewerName: 'Camila R.',
        response: null,
        hidden: false,
      })
      expect(review.photos).toHaveLength(1)
      const photo = await fetch(review.photos[0].url)
      expect(photo.status).toBe(200)
      expect(Buffer.from(await photo.arrayBuffer()).equals(PNG)).toBe(true)
      const [row] = await flow.sql<
        Array<{ storage_key: string; content_type: string; size_bytes: number }>
      >('SELECT storage_key, content_type, size_bytes FROM review_photo WHERE review_id = $1', [
        reviewId,
      ])
      expect(row).toEqual({ storage_key: key, content_type: 'image/png', size_bytes: PNG.length })

      const own = await http()
        .get(`/v1/orders/${delivered.id}/review`)
        .set(auth('camila'))
        .expect(200)
      expect((own.body as ReviewBody).id).toBe(reviewId)
    })

    it('una por pedido: la segunda es 409', async () => {
      const again = await createReview(delivered.id, valid).expect(409)
      expect((again.body as ErrorBody).code).toBe('REVIEW_ALREADY_EXISTS')
    })

    it('dos reseñas simultáneas del mismo pedido: una gana', async () => {
      const order = await flow.deliveredOrder()
      const results = await Promise.all([
        createReview(order.id, valid),
        createReview(order.id, valid),
      ])
      expect(results.map((r) => r.status).sort()).toEqual([201, 409])
      const [{ n }] = await flow.sql<Array<{ n: string }>>(
        'SELECT count(*) AS n FROM review WHERE order_id = $1',
        [order.id],
      )
      expect(Number(n)).toBe(1)
    })

    it('pedido no entregado: 409; de otro cliente o inexistente: 404', async () => {
      const pending = await flow.checkout()
      const notDelivered = await createReview(pending.id, valid).expect(409)
      expect((notDelivered.body as ErrorBody).code).toBe('ORDER_NOT_REVIEWABLE')
      const foreign = await createReview(delivered.id, valid, 'laura').expect(404)
      expect((foreign.body as ErrorBody).code).toBe('ORDER_NOT_FOUND')
      await createReview(demoId('no-existe'), valid).expect(404)
      await createReview('no-es-uuid', valid).expect(404)
      await createReview(delivered.id, valid, 'restaurant').expect(403)
    })

    it('valida calificaciones, comentario y máximo tres fotos', async () => {
      const order = await flow.deliveredOrder()
      for (const body of [
        { ...valid, foodRating: 0 },
        { ...valid, deliveryRating: 6 },
        { ...valid, foodRating: 4.5 },
        { ...valid, comment: '   ' },
        { ...valid, comment: 'x'.repeat(2001) },
        { ...valid, photoKeys: ['a', 'b', 'c', 'd'] },
        { ...valid, photoKeys: ['a', 'a'] },
        { ...valid, extra: true },
      ]) {
        const response = await createReview(order.id, body)
        expect([response.status, (response.body as ErrorBody).code]).toEqual([
          400,
          'VALIDATION_ERROR',
        ])
      }
    })

    it('foto de otro cliente, sin subir o ya usada: 422 y no se crea nada', async () => {
      const order = await flow.deliveredOrder()
      const lauraKey = await uploadedPhoto('laura')
      const signedNotUploaded = (
        (await requestUpload('camila', { contentType: 'image/jpeg', sizeBytes: 50 }).expect(201))
          .body as Upload
      ).key
      const [{ storage_key: usedKey }] = await flow.sql<Array<{ storage_key: string }>>(
        'SELECT storage_key FROM review_photo LIMIT 1',
      )
      const response = await createReview(order.id, {
        ...valid,
        photoKeys: [lauraKey, signedNotUploaded, usedKey],
      }).expect(422)
      expect(response.body).toMatchObject({
        code: 'INVALID_REVIEW_PHOTO',
        details: {
          photos: [
            { index: 0, reason: 'NOT_OWNED' },
            { index: 1, reason: 'NOT_UPLOADED' },
            { index: 2, reason: 'ALREADY_USED' },
          ],
        },
      })
      const [{ n }] = await flow.sql<Array<{ n: string }>>(
        'SELECT count(*) AS n FROM review WHERE order_id = $1',
        [order.id],
      )
      expect(Number(n)).toBe(0)
    })

    it('un texto subido como image/png se rechaza por su contenido (INVALID_CONTENT)', async () => {
      const order = await flow.deliveredOrder()
      const fake = await uploadedPhoto('camila', Buffer.from('hola, no soy una imagen PNG'))
      const response = await createReview(order.id, { ...valid, photoKeys: [fake] }).expect(422)
      expect(response.body).toMatchObject({
        code: 'INVALID_REVIEW_PHOTO',
        details: { photos: [{ index: 0, reason: 'INVALID_CONTENT' }] },
      })
    })

    it('la reseña nueva avisa al restaurante (D-26)', async () => {
      const order = await flow.deliveredOrder()
      await createReview(order.id, { ...valid, foodRating: 4 }).expect(201)
      await eventually(async () => {
        const [{ n }] = await flow.sql<Array<{ n: string }>>(
          `SELECT count(*) AS n FROM notification
           WHERE order_id = $1 AND message = $2`,
          [order.id, `${order.orderNumber}: recibiste una reseña nueva (comida: 4 de 5).`],
        )
        expect(Number(n)).toBe(1)
      })
    })
  })

  describe('lecturas públicas', () => {
    it('reseñas del restaurante y calificación del catálogo, sin datos personales', async () => {
      const page = await publicReviews()
      expect(page.total).toBeGreaterThanOrEqual(1)
      const item = page.items.find((review) => review.id === reviewId)
      expect(item).toBeDefined()
      expect(Object.keys(item ?? {}).sort()).toEqual(
        [
          'comment',
          'createdAt',
          'deliveryRating',
          'foodRating',
          'id',
          'photos',
          'recommendations',
          'response',
          'reviewerName',
        ].sort(),
      )
      expect(JSON.stringify(page)).not.toMatch(/cliente@|Ramírez|customerId/)

      const rating = await restaurantRating()
      expect(rating.reviewCount).toBe(page.total)
      const list = (await http().get('/v1/restaurants').expect(200)).body as Page<{
        id: string
        rating: Rating
      }>
      expect(list.items.find((r) => r.id === R1)?.rating).toEqual(rating)
      const other = list.items.find((r) => r.id === demoId('r2'))
      expect(other?.rating).toEqual({
        foodRatingAvg: null,
        deliveryRatingAvg: null,
        reviewCount: 0,
      })
    })

    it('reseñas y calificación del producto: solo pedidos que lo incluyen', async () => {
      const detail = (
        await http()
          .get(`/v1/products/${P(1)}`)
          .expect(200)
      ).body as { rating: Rating }
      expect(detail.rating.reviewCount).toBeGreaterThanOrEqual(1)
      const reviews = (
        await http()
          .get(`/v1/products/${P(1)}/reviews`)
          .expect(200)
      ).body as Page<ReviewBody>
      expect(reviews.items.map((r) => r.id)).toContain(reviewId)
      const none = (
        await http()
          .get(`/v1/products/${P(5)}/reviews`)
          .expect(200)
      ).body as Page<ReviewBody>
      expect(none.total).toBe(0)
      await http()
        .get(`/v1/products/${demoId('no-existe')}/reviews`)
        .expect(404)
      await http()
        .get(`/v1/restaurants/${demoId('no-existe')}/reviews`)
        .expect(404)
    })
  })

  describe('restaurante: respuesta y reporte', () => {
    it('responde una sola vez; otro restaurante no ve la reseña', async () => {
      const respond = (who: Parameters<typeof flow.auth>[0], response: string) =>
        http()
          .post(`/v1/restaurant/me/reviews/${reviewId}/response`)
          .set(auth(who))
          .send({ response })
      await respond('restaurant2', 'Gracias').expect(404)
      await respond('restaurant', '   ').expect(400)
      const ok = await respond('restaurant', ' ¡Gracias, Camila! ').expect(200)
      expect((ok.body as ReviewBody).response?.text).toBe('¡Gracias, Camila!')
      expect((await respond('restaurant', 'Otra').expect(409)).body).toMatchObject({
        code: 'REVIEW_ALREADY_RESPONDED',
      })
      const item = (await publicReviews()).items.find((review) => review.id === reviewId)
      expect(item?.response?.text).toBe('¡Gracias, Camila!')
      await http()
        .post(`/v1/restaurant/me/reviews/${reviewId}/response`)
        .set(auth('camila'))
        .send({ response: 'x' })
        .expect(403)
    })

    it('reporta, retira y vuelve a reportar; ve el nombre del cliente y el pedido', async () => {
      const report = (who: Parameters<typeof flow.auth>[0] = 'restaurant') =>
        http().post(`/v1/restaurant/me/reviews/${reviewId}/report`).set(auth(who))
      const withdraw = () =>
        http().delete(`/v1/restaurant/me/reviews/${reviewId}/report`).set(auth('restaurant'))
      await report('restaurant2').expect(404)
      expect((await report().expect(200)).body).toMatchObject({ reportedAt: expect.any(String) })
      expect((await report().expect(409)).body).toMatchObject({ code: 'REVIEW_ALREADY_REPORTED' })
      expect((await withdraw().expect(200)).body).toMatchObject({ reportedAt: null })
      expect((await withdraw().expect(409)).body).toMatchObject({ code: 'REVIEW_NOT_REPORTED' })
      await report().expect(200)

      const own = (
        await http().get('/v1/restaurant/me/reviews').set(auth('restaurant')).expect(200)
      ).body as Page<ReviewBody>
      expect(own.items.find((review) => review.id === reviewId)).toMatchObject({
        customerName: 'Camila Ramírez',
        orderNumber: delivered.orderNumber,
      })
      const other = (
        await http().get('/v1/restaurant/me/reviews').set(auth('restaurant2')).expect(200)
      ).body as Page<ReviewBody>
      expect(other.total).toBe(0)
    })
  })

  describe('moderación (admin)', () => {
    it('la cola muestra la reportada; ocultarla la saca del público y recalcula la calificación', async () => {
      await http().get('/v1/admin/reviews').set(auth('restaurant')).expect(403)
      const queue = (await http().get('/v1/admin/reviews').set(auth('admin')).expect(200))
        .body as Page<ReviewBody & { restaurant: { id: string } }>
      expect(queue.items.map((review) => review.id)).toEqual([reviewId])
      expect(queue.items[0].restaurant.id).toBe(R1)

      const before = await restaurantRating()
      const hidden = await http()
        .post(`/v1/admin/reviews/${reviewId}/hide`)
        .set(auth('admin'))
        .expect(200)
      expect(hidden.body).toMatchObject({ hidden: true, moderatedAt: expect.any(String) })
      await http().post(`/v1/admin/reviews/${reviewId}/hide`).set(auth('admin')).expect(409)

      expect((await publicReviews()).items.map((review) => review.id)).not.toContain(reviewId)
      const after = await restaurantRating()
      expect(after.reviewCount).toBe(before.reviewCount - 1)
      expect(
        (
          (await http().get('/v1/admin/reviews').set(auth('admin')).expect(200))
            .body as Page<ReviewBody>
        ).total,
      ).toBe(0)
      const hiddenList = (
        await http().get('/v1/admin/reviews?status=HIDDEN').set(auth('admin')).expect(200)
      ).body as Page<ReviewBody>
      expect(hiddenList.items.map((review) => review.id)).toEqual([reviewId])

      // Ya moderada: el restaurante no la vuelve a reportar ni retira el reporte.
      const report = await http()
        .post(`/v1/restaurant/me/reviews/${reviewId}/report`)
        .set(auth('restaurant'))
        .expect(409)
      expect((report.body as ErrorBody).code).toBe('REVIEW_ALREADY_MODERATED')
      // El cliente la sigue viendo como oculta.
      const own = await http()
        .get(`/v1/orders/${delivered.id}/review`)
        .set(auth('camila'))
        .expect(200)
      expect((own.body as ReviewBody).hidden).toBe(true)
    })

    it('restaurar la vuelve a mostrar; sin nada que moderar es 409', async () => {
      await http().post(`/v1/admin/reviews/${reviewId}/restore`).set(auth('admin')).expect(200)
      expect((await publicReviews()).items.map((review) => review.id)).toContain(reviewId)
      const again = await http()
        .post(`/v1/admin/reviews/${reviewId}/restore`)
        .set(auth('admin'))
        .expect(409)
      expect((again.body as ErrorBody).code).toBe('REVIEW_NOT_MODERATABLE')
      await http()
        .post(`/v1/admin/reviews/${demoId('no-existe')}/hide`)
        .set(auth('admin'))
        .expect(404)
    })
  })
})
