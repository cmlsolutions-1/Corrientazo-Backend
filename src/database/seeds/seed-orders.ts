import { createHash } from 'node:crypto'
import type { DataSource, EntityManager } from 'typeorm'
import { DEFAULT_COURIER_COMMISSION_PCT } from './demo-data.js'
import type { OrderStatus } from '../../modules/ordering/entities/customer-order.entity.js'
import { STATUS_LABEL } from '../../modules/ordering/order-state-machine.js'
import { demoId } from './demo-id.js'

type DemoOrderState = 'DELIVERED' | 'PREPARING' | 'PENDING'

interface DemoOrder {
  key: string
  state: DemoOrderState
  /** Hace cuántas horas se creó. */
  hoursAgo: number
}

/**
 * Pedidos de demostración de Camila en Cocina de Doña María (un plato de Frijoles):
 * - entregado y pagado (recaudo corroborado por el admin, como `DEMO-WOMPI-RECAUDO-1` del frontend),
 *   con las finanzas consolidadas y la entrega corroborada: listo para liquidar, como
 *   `demoPayableOrder` (sin pagos a proveedores autorizados todavía);
 * - en preparación, pagado por webhook y asignado a Juan David;
 * - pendiente de pago: el restaurante lo ve como "Esperando pago" y no puede confirmarlo (D-15);
 *   pasado PAYMENT_PENDING_TTL la tarea de expiración anula el cobro y cancela el pedido (D-12).
 */
const DEMO_ORDERS: DemoOrder[] = [
  { key: 'o-delivered', state: 'DELIVERED', hoursAgo: 26 },
  { key: 'o-preparing', state: 'PREPARING', hoursAgo: 0 },
  { key: 'o-pending-payment', state: 'PENDING', hoursAgo: 0 },
]

const STATUS_PATH: Record<DemoOrderState, string[]> = {
  PENDING: [],
  PREPARING: ['CONFIRMED', 'PREPARING'],
  DELIVERED: ['CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY', 'DELIVERED'],
}

/** QR determinista (40 hex) para que el seed sea reproducible. */
const qr = (key: string) => createHash('sha1').update(`demo-qr:${key}`).digest('hex')

/**
 * Solo para `npm run seed` y el contenedor de desarrollo (no para las pruebas, que necesitan una
 * base sin pedidos). Idempotente: un pedido que ya existe se salta entero, sin consumir números de
 * `order_number_seq`. Devuelve cuántos pedidos insertó.
 */
export async function seedDemoOrders(dataSource: DataSource): Promise<number> {
  return dataSource.transaction(async (manager) => {
    let inserted = 0
    for (const order of DEMO_ORDERS) {
      const exists = await manager.query<unknown[]>('SELECT 1 FROM customer_order WHERE id = $1', [
        demoId(order.key),
      ])
      if (exists.length) continue
      await insertOrder(manager, order)
      inserted += 1
    }
    return inserted
  })
}

async function insertOrder(manager: EntityManager, order: DemoOrder): Promise<void> {
  const orderId = demoId(order.key)
  const checkoutId = demoId(`${order.key}-checkout`)
  const customerId = demoId('u-client')
  const adminId = demoId('u-admin')
  const createdAt = `now() - interval '${order.hoursAgo} hours'`

  await manager.query(
    `INSERT INTO checkout (id, user_id, payment_method_code, delivery_mode, idempotency_key, created_at)
     VALUES ($1, $2, 'WOMPI', 'ASAP', $3, ${createdAt})`,
    [checkoutId, customerId, demoId(`${order.key}-idempotency`)],
  )
  // Montos como los calcula el checkout: precio del producto, tarifa del primer tramo (a1 queda a
  // ~0,3 km del restaurante) y las comisiones del restaurante y del domiciliario.
  await manager.query(
    `INSERT INTO customer_order (id, checkout_id, customer_id, restaurant_id, status,
       prep_estimate_minutes, food_subtotal, delivery_fee, food_commission_pct,
       delivery_commission_pct, finances_posted_at, created_at)
     SELECT $1, $2, $3, r.id, $4, p.prep_minutes, p.price,
       (SELECT fee FROM delivery_fee_tier WHERE city_id IS NULL ORDER BY max_km LIMIT 1),
       r.service_commission_pct, $5,
       CASE WHEN $4::varchar = 'DELIVERED' THEN ${createdAt} + interval '45 minutes' END,
       ${createdAt}
     FROM restaurant r JOIN product p ON p.restaurant_id = r.id
     WHERE r.id = $6 AND p.id = $7`,
    [
      orderId,
      checkoutId,
      customerId,
      order.state,
      DEFAULT_COURIER_COMMISSION_PCT,
      demoId('r1'),
      demoId('p1'),
    ],
  )
  await manager.query(
    `INSERT INTO order_item (order_id, item_type, product_id, item_name, meal_service, unit_price,
       quantity)
     SELECT $1, 'PRODUCT', id, name, meal_service, price, 1 FROM product WHERE id = $2`,
    [orderId, demoId('p1')],
  )
  await insertDelivery(manager, order, orderId, createdAt)
  await insertPayments(manager, order, orderId, checkoutId, adminId, createdAt)
  await insertHistory(manager, order, orderId, customerId, adminId)
  await insertReview(manager, order, orderId)
  await insertNotifications(manager, order, orderId, customerId)
}

/**
 * La reseña de Camila de `createSeed()` (rv3: pedido entregado de Cocina de Doña María, con la
 * respuesta del restaurante). Sin fotos, como en el frontend.
 */
async function insertReview(manager: EntityManager, order: DemoOrder, orderId: string) {
  if (order.state !== 'DELIVERED') return
  await manager.query(
    `INSERT INTO review (order_id, food_rating, delivery_rating, comment, recommendations,
       restaurant_response, responded_at, created_at)
     VALUES ($1, 5, 4, $2, $3, $4, now() - interval '20 hours', now() - interval '24 hours')
     ON CONFLICT (order_id) DO NOTHING`,
    [
      orderId,
      'La bandeja estaba completa y todo se sentía fresco. Volvería a pedir.',
      'El chicharrón y los frijoles',
      'Gracias por confiar en nuestra cocina, Camila.',
    ],
  )
}

/**
 * Avisos coherentes con cada pedido, con los mismos textos que crean los listeners: al cliente
 * (entregado, ya leído; en preparación, sin leer), al restaurante (pedido nuevo) y al domiciliario
 * (asignación automática). Se insertan junto con su pedido, así que el seed sigue idempotente.
 */
async function insertNotifications(
  manager: EntityManager,
  order: DemoOrder,
  orderId: string,
  customerId: string,
) {
  const [{ order_number: number }] = await manager.query<Array<{ order_number: string }>>(
    'SELECT order_number FROM customer_order WHERE id = $1',
    [orderId],
  )
  const owner = demoId('u-rest1')
  const courier = demoId('u-courier1')
  const notifications: Array<[string, string, boolean]> = [
    [courier, `Te asignamos automáticamente el pedido ${number}.`, order.state === 'DELIVERED'],
  ]
  // D-15: el restaurante recibe el aviso de pedido nuevo cuando el pago queda aprobado.
  if (order.state !== 'PENDING') {
    notifications.unshift([
      owner,
      `Nuevo pedido ${number}; domiciliario asignado: Juan David.`,
      true,
    ])
  }
  if (order.state === 'DELIVERED') {
    notifications.push([customerId, `${number} fue entregado. Ya puedes reseñarlo.`, true])
  }
  if (order.state === 'PREPARING') {
    notifications.push([customerId, `${number}: En preparación`, false])
  }
  for (const [userId, message, read] of notifications) {
    await manager.query(
      `INSERT INTO notification (user_id, order_id, message, read_at, created_at)
       VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END,
         (SELECT created_at FROM customer_order WHERE id = $2))`,
      [userId, orderId, message, read],
    )
  }
}

/**
 * Asignada a Juan David desde el checkout (RN-06); la entregada, recogida y entregada con QR y
 * corroborada por el admin.
 */
async function insertDelivery(
  manager: EntityManager,
  order: DemoOrder,
  orderId: string,
  createdAt: string,
): Promise<void> {
  const delivered = order.state === 'DELIVERED'
  const at = (minutes: number) =>
    `CASE WHEN $4 THEN ${createdAt} + interval '${minutes} minutes' END`
  await manager.query(
    `INSERT INTO delivery (order_id, courier_id, assignment_status, assigned_at, accepted_at,
       pickup_qr_token, delivery_qr_token, picked_up_at, delivered_at, city_id, address_label,
       address_line, sector, reference, latitude, longitude, distance_km, reviewed_at,
       reviewed_by_user_id)
     SELECT $1, $2, $3, ${createdAt}, ${at(2)}, $5, $6, ${at(30)}, ${at(45)},
       a.city_id, a.label, a.address_line, a.sector, a.reference, a.latitude, a.longitude, 0.3,
       ${at(60)}, $8
     FROM customer_address a WHERE a.id = $7`,
    [
      orderId,
      demoId('d1'),
      delivered ? 'ACCEPTED' : 'ASSIGNED',
      delivered,
      delivered ? qr(`${order.key}-pickup`) : null,
      delivered ? qr(`${order.key}-delivery`) : null,
      demoId('a1'),
      delivered ? demoId('u-admin') : null,
    ],
  )
}

async function insertPayments(
  manager: EntityManager,
  order: DemoOrder,
  orderId: string,
  checkoutId: string,
  adminId: string,
  createdAt: string,
): Promise<void> {
  const paid = order.state !== 'PENDING'
  const manual = order.state === 'DELIVERED'
  await manager.query(
    `INSERT INTO order_payment (order_id, concept, status, status_changed_at,
       status_changed_by_user_id, created_at)
     SELECT $1, concept, $2, CASE WHEN $3 THEN now() END, $4, ${createdAt}
     FROM unnest(ARRAY['FOOD', 'DELIVERY']) AS concept`,
    [orderId, paid ? 'APPROVED' : 'PENDING', paid, manual ? adminId : null],
  )
  await manager.query(
    `INSERT INTO payment_transaction (checkout_id, transaction_type, gateway, gateway_reference,
       idempotency_key, amount, currency, status, status_detail, confirmed_by_user_id, confirmed_at,
       created_at)
     SELECT $1, 'CHARGE', 'WOMPI', $2, $3, total_amount, 'COP', $4, $5, $6,
       CASE WHEN $6::uuid IS NULL THEN NULL ELSE now() END, ${createdAt}
     FROM customer_order WHERE id = $7`,
    [
      checkoutId,
      paid ? (manual ? 'DEMO-WOMPI-RECAUDO-1' : 'demo-webhook-preparing-1') : null,
      demoId(`${order.key}-charge`),
      paid ? 'APPROVED' : 'PENDING',
      manual ? 'Recaudo corroborado manualmente en el dashboard de la pasarela' : null,
      manual ? adminId : null,
      orderId,
    ],
  )
}

interface HistoryEvent {
  type: string
  description: string
  actor: string | null
  from?: string
  to?: string
  metadata?: object
}

/** Historial coherente con lo que escriben los servicios, un minuto entre evento y evento. */
async function insertHistory(
  manager: EntityManager,
  order: DemoOrder,
  orderId: string,
  customerId: string,
  adminId: string,
): Promise<void> {
  const restaurant = demoId('u-rest1')
  const courier = demoId('u-courier1')
  const manual = order.state === 'DELIVERED'
  const events: HistoryEvent[] = [
    { type: 'CREATED', description: 'Pedido creado', actor: customerId, to: 'PENDING' },
    {
      type: 'COURIER_ASSIGNED',
      description: 'Domiciliario asignado automáticamente',
      actor: null,
      metadata: { courierId: demoId('d1'), source: 'AUTO' },
    },
  ]
  if (order.state !== 'PENDING') {
    events.push({
      type: 'PAYMENT_STATUS_CHANGED',
      description: manual
        ? 'Pago aprobado: recaudo corroborado por Corrientazo'
        : 'Pago aprobado por la pasarela',
      actor: manual ? adminId : null,
      metadata: {
        status: 'APPROVED',
        concepts: ['FOOD', 'DELIVERY'],
        source: manual ? 'MANUAL' : 'WEBHOOK',
      },
    })
  }
  let from = 'PENDING'
  for (const to of STATUS_PATH[order.state]) {
    const byCourier = to === 'ON_THE_WAY' || to === 'DELIVERED'
    if (to === 'ON_THE_WAY') {
      events.push({
        type: 'PICKUP_VERIFIED',
        description: 'Recogida verificada con QR del restaurante',
        actor: courier,
      })
    }
    if (to === 'DELIVERED') {
      events.push({
        type: 'DELIVERY_VERIFIED',
        description: 'Entrega verificada con QR del cliente; servicio listo para liquidación',
        actor: courier,
      })
    }
    events.push({
      type: 'STATUS_CHANGED',
      description: `Estado: ${STATUS_LABEL[to as OrderStatus]}`,
      actor: byCourier ? courier : restaurant,
      from,
      to,
    })
    from = to
  }
  if (order.state === 'DELIVERED') {
    events.push({
      type: 'DELIVERY_REVIEWED',
      description: 'Entrega corroborada por superadministración',
      actor: adminId,
    })
  }
  const start = Date.now() - order.hoursAgo * 3_600_000
  for (const [index, event] of events.entries()) {
    await manager.query(
      `INSERT INTO order_event (order_id, event_type, from_status, to_status, actor_user_id,
         description, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        orderId,
        event.type,
        event.from ?? null,
        event.to ?? null,
        event.actor,
        event.description,
        JSON.stringify(event.metadata ?? {}),
        new Date(start + index * 60_000),
      ],
    )
  }
}
