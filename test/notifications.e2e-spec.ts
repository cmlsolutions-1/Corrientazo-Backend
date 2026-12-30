import { randomUUID } from 'node:crypto'
import { DEMO_PASSWORD } from '../src/database/seeds/demo-data.js'
import { argon2Hasher, seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { NotificationsService } from '../src/modules/notifications/notifications.service.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { D2, type DemoUser, eventually, orderFlow, P } from './support/order-flow.js'
import { createTestApp, type TestApp } from './support/test-app.js'

interface NotificationBody {
  id: string
  message: string
  orderId: string | null
  read: boolean
  readAt: string | null
  createdAt: string
}
interface NotificationPage {
  items: NotificationBody[]
  total: number
  unreadCount: number
}

describe('Notificaciones (e2e)', () => {
  let testApp: TestApp
  let flow: ReturnType<typeof orderFlow>

  const http = () => flow.http()
  const auth = (who: DemoUser) => flow.auth(who)
  const page = async (who: DemoUser, query = '') =>
    (await http().get(`/v1/notifications${query}`).set(auth(who)).expect(200))
      .body as NotificationPage
  const messagesOf = async (who: DemoUser, orderId: string) =>
    (await page(who, '?limit=100')).items
      .filter((item) => item.orderId === orderId)
      .map((item) => item.message)
      .reverse()
  /** Espera a que lleguen exactamente esos avisos del pedido (se crean después de responder). */
  const expectMessages = (who: DemoUser, orderId: string, expected: string[]) =>
    eventually(async () => {
      expect(await messagesOf(who, orderId)).toEqual(expected)
    })

  beforeAll(async () => {
    testApp = await createTestApp()
    flow = orderFlow(testApp)
    const hash = await argon2Hasher(DEMO_PASSWORD)
    await seedDemoData(testApp.database.dataSource, () => Promise.resolve(hash))
    await flow.loginAll()
  })

  beforeEach(async () => {
    await flow.sql('UPDATE product SET stock = 50 WHERE id = ANY($1::uuid[])', [[P(1), P(5)]])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testApp?.close()
  })

  it('flujo completo: cada rol recibe los avisos de su parte del pedido', async () => {
    const order = await flow.deliveredOrder()
    const n = order.orderNumber
    await expectMessages('restaurant', order.id, [
      `Nuevo pedido ${n}; domiciliario asignado: Juan David.`,
    ])
    await expectMessages('courier', order.id, [
      `Te asignamos automáticamente el pedido ${n}.`,
      `${n} está listo. Ya puedes recogerlo en Cocina de Doña María.`,
    ])
    await expectMessages('camila', order.id, [
      `${n}: pago aprobado.`,
      `${n}: Confirmado`,
      `${n}: En preparación`,
      `${n}: Listo para recoger`,
      `${n} fue recogido y va en camino.`,
      `${n} fue entregado. Ya puedes reseñarlo.`,
    ])
    // Nadie más recibe avisos de este pedido.
    for (const who of ['laura', 'restaurant2', 'courier2', 'admin'] as const) {
      expect(await messagesOf(who, order.id)).toEqual([])
    }
  })

  it('listo sin aceptar y reasignado después: cada domiciliario sabe que ya puede recogerlo', async () => {
    const order = await flow.paidOrder()
    const n = order.orderNumber
    for (const to of ['CONFIRMED', 'PREPARING', 'READY']) {
      await http()
        .post(`/v1/restaurant/me/orders/${order.id}/transitions`)
        .set(auth('restaurant'))
        .send({ to })
        .expect(200)
    }
    // Aún no aceptó la asignación: igual recibe el aviso.
    await expectMessages('courier', order.id, [
      `Te asignamos automáticamente el pedido ${n}.`,
      `${n} está listo. Ya puedes recogerlo en Cocina de Doña María.`,
    ])
    await flow.sql('UPDATE courier SET available = true WHERE id = $1', [D2])
    await http()
      .put(`/v1/admin/orders/${order.id}/courier`)
      .set(auth('admin'))
      .send({ courierId: D2 })
      .expect(200)
    await expectMessages('courier2', order.id, [
      `Te asignaron el pedido ${n}. Ya está listo: recógelo en Cocina de Doña María.`,
    ])
  })

  it('cancelación del cliente: avisa al restaurante y libera al domiciliario', async () => {
    const order = await flow.checkout()
    // D-15: sin pago aprobado el restaurante aún no recibió el aviso de pedido nuevo.
    await eventually(async () => {
      expect(await messagesOf('courier', order.id)).toHaveLength(1)
    })
    expect(await messagesOf('restaurant', order.id)).toEqual([])
    await http().post(`/v1/orders/${order.id}/cancel`).set(auth('camila')).expect(200)
    const n = order.orderNumber
    await expectMessages('restaurant', order.id, [`${n}: Cancelado`])
    await expectMessages('courier', order.id, [
      `Te asignamos automáticamente el pedido ${n}.`,
      `Ya no tienes asignado el pedido ${n}.`,
    ])
    expect(await messagesOf('camila', order.id)).toEqual([])
  })

  it('NO_RECIBIDO: cliente, restaurante y superadmins', async () => {
    const order = await flow.paidOrder()
    await flow.toOnTheWay(order)
    await flow.courierPost(order, 'fail', { reason: 'REFUSED' }).expect(200)
    const text = `${order.orderNumber}: entrega no completada (El cliente rechazó recibir el pedido). Caso pendiente de revisión.`
    await eventually(async () => {
      expect(await messagesOf('admin', order.id)).toEqual([text])
      expect((await messagesOf('camila', order.id)).at(-1)).toBe(text)
      expect((await messagesOf('restaurant', order.id)).at(-1)).toBe(text)
    })
  })

  it('pago no aprobado por la pasarela: aviso al cliente', async () => {
    const order = await flow.checkout()
    await http()
      .post(`/v1/dev/payments/checkouts/${order.checkoutId}/events`)
      .set(auth('camila'))
      .send({ status: 'DECLINED' })
      .expect(200)
    await expectMessages('camila', order.id, [`${order.orderNumber}: el pago no fue aprobado.`])
  })

  it('liquidación pagada: aviso al proveedor, sin referencia ni monto', async () => {
    const order = await flow.deliveredOrder()
    const admin = auth('admin')
    await http()
      .post(`/v1/admin/orders/${order.id}/delivery-review`)
      .set(admin)
      .send({})
      .expect(200)
    await http()
      .post(`/v1/admin/orders/${order.id}/payouts/restaurant/authorize`)
      .set(admin)
      .send({})
      .expect(201)
    const reference = `WOMPI-${randomUUID()}`
    await http()
      .post(`/v1/admin/orders/${order.id}/payouts/restaurant/paid`)
      .set(admin)
      .send({ wompiReference: reference })
      .expect(200)
    await eventually(async () => {
      const messages = await messagesOf('restaurant', order.id)
      expect(messages.at(-1)).toBe(
        `${order.orderNumber}: Corrientazo registró el pago de tu liquidación.`,
      )
      expect(messages.join(' ')).not.toContain(reference)
    })
  })

  it('cada usuario solo ve y marca las suyas; leer una, el contador y leer todas', async () => {
    const camila = await page('camila')
    expect(camila.unreadCount).toBeGreaterThan(0)
    const first = camila.items[0]
    expect(first.read).toBe(false)

    await http().post(`/v1/notifications/${first.id}/read`).set(auth('laura')).expect(404)
    await http().post('/v1/notifications/no-es-uuid/read').set(auth('camila')).expect(404)
    expect((await page('laura')).items.map((item) => item.id)).not.toContain(first.id)

    const read = await http()
      .post(`/v1/notifications/${first.id}/read`)
      .set(auth('camila'))
      .expect(200)
    expect(read.body).toMatchObject({ id: first.id, read: true, readAt: expect.any(String) })
    const again = await http()
      .post(`/v1/notifications/${first.id}/read`)
      .set(auth('camila'))
      .expect(200)
    expect((again.body as NotificationBody).readAt).toBe((read.body as NotificationBody).readAt)

    const counter = await http()
      .get('/v1/notifications/unread-count')
      .set(auth('camila'))
      .expect(200)
    expect(counter.body).toEqual({ unreadCount: camila.unreadCount - 1 })
    const unreadOnly = await page('camila', '?unread=true&limit=100')
    expect(unreadOnly.items.every((item) => !item.read)).toBe(true)
    expect(unreadOnly.total).toBe(camila.unreadCount - 1)

    const lauraBefore = (await page('laura')).unreadCount
    const all = await http().post('/v1/notifications/read-all').set(auth('camila')).expect(200)
    expect(all.body).toEqual({ updated: camila.unreadCount - 1 })
    expect((await page('camila')).unreadCount).toBe(0)
    expect((await page('laura')).unreadCount).toBe(lauraBefore)

    await http().get('/v1/notifications').expect(401)
    await http().get('/v1/notifications?unread=quizas').set(auth('camila')).expect(400)
  })

  it('si guardar el aviso falla, el pedido no se revierte', async () => {
    const order = await flow.paidOrder()
    const service = testApp.app.get(NotificationsService)
    const notify = vi.spyOn(service, 'notify').mockRejectedValue(new Error('falla simulada'))
    await flow.courierPost(order, 'accept').expect(200)
    const response = await http()
      .post(`/v1/restaurant/me/orders/${order.id}/transitions`)
      .set(auth('restaurant'))
      .send({ to: 'CONFIRMED' })
      .expect(200)
    expect((response.body as { status: string }).status).toBe('CONFIRMED')
    await eventually(() => {
      expect(notify).toHaveBeenCalled()
      return Promise.resolve()
    })
    const [row] = await flow.sql<Array<{ status: string }>>(
      'SELECT status FROM customer_order WHERE id = $1',
      [order.id],
    )
    expect(row.status).toBe('CONFIRMED')
    expect(await messagesOf('camila', order.id)).not.toContain(`${order.orderNumber}: Confirmado`)
  })

  it('suspender un domiciliario o un restaurante con pedidos en curso avisa a los superadmins (D-20)', async () => {
    const order = await flow.checkout('camila', 5, D2)
    const adminMessages = async () =>
      (await page('admin', '?limit=100')).items.map((item) => item.message)
    const [{ id: courierUser }] = await flow.sql<Array<{ id: string }>>(
      `SELECT user_id AS id FROM courier WHERE id = $1`,
      [D2],
    )
    try {
      await http()
        .patch(`/v1/admin/users/${courierUser}/status`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(200)
      await eventually(async () => {
        expect(
          (await adminMessages()).find(
            (message) =>
              message.startsWith('Se suspendió la cuenta de Andrea López (domiciliario)') &&
              message.includes(order.orderNumber),
          ),
        ).toBeDefined()
      })
      // El pedido sigue igual: no se cancela ni se desasigna.
      const [row] = await flow.sql<Array<{ status: string; courier_id: string | null }>>(
        `SELECT o.status, d.courier_id FROM customer_order o JOIN delivery d ON d.order_id = o.id
         WHERE o.id = $1`,
        [order.id],
      )
      expect(row).toEqual({ status: 'PENDING', courier_id: D2 })

      await http()
        .patch(`/v1/admin/restaurants/${demoId('r2')}`)
        .set(auth('admin'))
        .send({ active: false })
        .expect(200)
      await eventually(async () => {
        expect(
          (await adminMessages()).find(
            (message) =>
              message.startsWith('Se suspendió el restaurante') &&
              message.includes(order.orderNumber),
          ),
        ).toBeDefined()
      })
    } finally {
      await http()
        .patch(`/v1/admin/users/${courierUser}/status`)
        .set(auth('admin'))
        .send({ active: true })
      await http()
        .patch(`/v1/admin/restaurants/${demoId('r2')}`)
        .set(auth('admin'))
        .send({ active: true })
      await flow.loginAll()
    }
  })
})
