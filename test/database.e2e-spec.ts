import { DataSource } from 'typeorm'
import { buildDataSourceOptions } from '../src/database/database.options.js'
import { ReferenceMenuOptionGroups1798126800000 } from '../src/database/migrations/1798126800000-ReferenceMenuOptionGroups.js'
import {
  demoAddresses,
  demoCourierCompanies,
  demoCouriers,
  demoPayoutAccounts,
  demoCustomMenuOptions,
  demoProducts,
  demoPromotions,
  demoRestaurants,
  demoUsers,
} from '../src/database/seeds/demo-data.js'
import { demoId } from '../src/database/seeds/demo-id.js'
import { seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import { seedDemoOrders } from '../src/database/seeds/seed-orders.js'
import {
  createTestDatabase,
  projectMigrations,
  type TestDatabase,
} from './support/test-database.js'

/** Tablas creadas hasta la Fase 8 (reseñas y notificaciones). Crece fase a fase. */
const EXPECTED_TABLES = [
  'allergen',
  'app_user',
  'auth_refresh_token',
  'cart',
  'cart_item',
  'cart_item_option',
  'checkout',
  'city',
  'commission_rule',
  'courier',
  'courier_company',
  'courier_incident',
  'custom_menu_option',
  'customer_address',
  'customer_order',
  'delivery',
  'delivery_assignment_rejection',
  'delivery_call_attempt',
  'delivery_fee_tier',
  'menu_option_group',
  'notification',
  'order_chat_message',
  'order_chat_read',
  'order_event',
  'order_item',
  'order_item_option',
  'order_payment',
  'password_reset_token',
  'payment_transaction',
  'payout_account',
  'platform_payment_method',
  'platform_promotion',
  'product',
  'product_allergen',
  'product_ingredient',
  'promotion',
  'provider_payout',
  'restaurant',
  'restaurant_service',
  'review',
  'review_photo',
  'service_schedule',
  'user_identity',
]

/** Tablas con `updated_at`: cada una tiene su trigger `trg_<tabla>_updated_at` (schema.sql §13). */
/** Tablas de solo inserción: trigger `trg_<tabla>_immutable` con fn_forbid_mutation (§13). */
const INSERT_ONLY_TABLES = [
  'commission_rule',
  'delivery_assignment_rejection',
  'delivery_call_attempt',
  'order_chat_message',
  'order_event',
]

const UPDATED_AT_TABLES = [
  'app_user',
  'cart',
  'cart_item',
  'city',
  'courier',
  'courier_company',
  'custom_menu_option',
  'customer_address',
  'customer_order',
  'delivery',
  'delivery_fee_tier',
  'order_chat_read',
  'order_payment',
  'payment_transaction',
  'payout_account',
  'platform_payment_method',
  'platform_promotion',
  'product',
  'promotion',
  'provider_payout',
  'restaurant',
  'restaurant_service',
  'review',
  'service_schedule',
]

async function count(dataSource: DataSource, sql: string): Promise<number> {
  const [row] = await dataSource.query<Array<{ n: string }>>(sql)
  return Number(row.n)
}

async function tables(dataSource: DataSource): Promise<string[]> {
  const rows = await dataSource.query<Array<{ table_name: string }>>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       AND table_name NOT IN ('typeorm_migrations', 'typeorm_metadata')
     ORDER BY table_name`,
  )
  return rows.map((row) => row.table_name)
}

describe('Migraciones y seeds (e2e, PostgreSQL 16)', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await createTestDatabase()
  })

  afterAll(async () => {
    await database?.drop()
  })

  it('las migraciones crean las tablas de la fase, los triggers y la extensión citext', async () => {
    const { dataSource } = database
    const executed = await dataSource.runMigrations()
    expect(executed).toHaveLength(projectMigrations.length)

    expect(await tables(dataSource)).toEqual(EXPECTED_TABLES)
    const triggers = await dataSource.query<Array<{ tgname: string }>>(
      `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`,
    )
    expect(triggers.map((row) => row.tgname)).toEqual(
      [
        ...UPDATED_AT_TABLES.map((table) => `trg_${table}_updated_at`),
        ...INSERT_ONLY_TABLES.map((table) => `trg_${table}_immutable`),
        'trg_courier_availability_guard',
        'trg_courier_incident_goes_offline',
      ].sort(),
    )
    expect(
      await count(dataSource, `SELECT count(*) AS n FROM pg_extension WHERE extname = 'citext'`),
    ).toBe(1)
  })

  it('las migraciones corren sin cargar entidades, como el runner del contenedor', async () => {
    const other = await createTestDatabase()
    try {
      await other.dataSource.destroy()
      const bare = new DataSource(
        buildDataSourceOptions({ DATABASE_URL: other.url }, { migrations: projectMigrations }),
      )
      await bare.initialize()
      try {
        expect(await bare.runMigrations()).toHaveLength(projectMigrations.length)
      } finally {
        await bare.destroy()
      }
    } finally {
      await other.drop()
    }
  })

  it('las entidades y las migraciones no divergen (equivale a migration:generate --check)', async () => {
    const pending = await database.dataSource.driver.createSchemaBuilder().log()
    expect(pending.upQueries.map((query) => query.query)).toEqual([])
  })

  it('las migraciones de datos cargan los datos de referencia de schema.sql §14', async () => {
    const { dataSource } = database
    const cities = await dataSource.query<Array<{ name: string; department: string }>>(
      'SELECT name, department FROM city ORDER BY name',
    )
    expect(cities).toEqual([
      { name: 'Armenia', department: 'Quindío' },
      { name: 'Manizales', department: 'Caldas' },
      { name: 'Pereira', department: 'Risaralda' },
    ])
    const groups = await dataSource.query<Array<{ meal_service: string; n: string }>>(
      'SELECT meal_service, count(*) AS n FROM menu_option_group GROUP BY meal_service ORDER BY 1',
    )
    expect(groups).toEqual([
      { meal_service: 'BREAKFAST', n: '6' },
      { meal_service: 'DINNER', n: '8' },
      { meal_service: 'LUNCH', n: '9' },
    ])
    const tiers = await dataSource.query<
      Array<{ city_id: string | null; max_km: string; fee: string }>
    >('SELECT city_id, max_km, fee FROM delivery_fee_tier ORDER BY max_km')
    expect(tiers).toEqual(
      [
        ['2.00', '4000'],
        ['4.00', '5000'],
        ['6.00', '6000'],
        ['8.00', '7000'],
        ['10.00', '8000'],
      ].map(([max_km, fee]) => ({ city_id: null, max_km, fee })),
    )
    expect(
      await dataSource.query(
        'SELECT code, label, channel, active, sort_order FROM platform_payment_method',
      ),
    ).toEqual([{ code: 'WOMPI', label: 'Wompi', channel: 'GATEWAY', active: true, sort_order: 1 }])
    const rules = await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT city_id, food_commission_pct, delivery_commission_pct,
              effective_from = '2026-01-01T00:00:00-05:00'::timestamptz AS from_2026
       FROM commission_rule`,
    )
    expect(rules).toEqual([
      {
        city_id: null,
        food_commission_pct: '15.00',
        delivery_commission_pct: '10.00',
        from_2026: true,
      },
    ])
    // Sin datos de demostración: el seed no los siembra aquí.
    expect(await count(dataSource, 'SELECT count(*) AS n FROM restaurant')).toBe(0)
    expect(await count(dataSource, 'SELECT count(*) AS n FROM allergen')).toBe(0)
  })

  it('las restricciones de schema.sql existen en la BD', async () => {
    const { dataSource } = database
    const constraints = await dataSource.query<Array<{ conname: string }>>(
      `SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
       WHERE t.relname = ANY($1)
       ORDER BY conname`,
      [EXPECTED_TABLES],
    )
    expect(constraints.map((row) => row.conname)).toEqual(
      expect.arrayContaining([
        'ck_app_user_credentials',
        'ck_app_user_full_name',
        'ck_app_user_role',
        'uq_app_user_email',
        'uq_app_user_id_role',
        'ck_user_identity_provider',
        'uq_user_identity_subject',
        'uq_user_identity_user',
        'user_identity_user_id_fkey',
        'uq_auth_refresh_token_hash',
        'auth_refresh_token_user_id_fkey',
        'uq_password_reset_token_hash',
        'password_reset_token_user_id_fkey',
        'uq_city_name_department',
        'fk_restaurant_owner',
        'restaurant_city_id_fkey',
        'uq_restaurant_owner',
        'uq_restaurant_slug',
        'ck_restaurant_commission',
        'ck_restaurant_owner_role',
        'ck_restaurant_slug',
        'ck_restaurant_latitude',
        'ck_restaurant_longitude',
        'ck_restaurant_notice',
        'ck_restaurant_schedule_days',
        'ck_restaurant_capacity',
        'ck_restaurant_service_meal',
        'uq_restaurant_service',
        'restaurant_service_restaurant_id_fkey',
        'ck_service_schedule_weekday',
        'ck_service_schedule_range',
        'uq_service_schedule_day',
        'service_schedule_restaurant_service_id_fkey',
        'uq_allergen_name',
        'ck_product_name',
        'ck_product_meal_service',
        'ck_product_type',
        'ck_product_price',
        'ck_product_stock',
        'ck_product_prep_minutes',
        'uq_product_id_restaurant',
        'product_restaurant_id_fkey',
        'pk_product_ingredient',
        'ck_product_ingredient_order',
        'product_ingredient_product_id_fkey',
        'pk_product_allergen',
        'product_allergen_product_id_fkey',
        'product_allergen_allergen_id_fkey',
        'ck_promotion_name',
        'ck_promotion_price',
        'ck_promotion_dates',
        'ck_promotion_meal',
        'ck_promotion_kind',
        'promotion_restaurant_id_fkey',
        'fk_promotion_product',
        'ck_menu_option_group_meal',
        'uq_menu_option_group',
        'ck_custom_menu_option_name',
        'ck_custom_menu_option_price',
        'custom_menu_option_restaurant_id_fkey',
        'custom_menu_option_option_group_id_fkey',
        'ck_customer_address_coords',
        'ck_customer_address_text',
        'customer_address_user_id_fkey',
        'customer_address_city_id_fkey',
        'uq_cart_user',
        'cart_user_id_fkey',
        'ck_cart_item_type',
        'ck_cart_item_meal',
        'ck_cart_item_quantity',
        'ck_cart_item_price',
        'ck_cart_item_kind',
        'cart_item_cart_id_fkey',
        'cart_item_product_id_fkey',
        'cart_item_promotion_id_fkey',
        'cart_item_restaurant_id_fkey',
        'pk_cart_item_option',
        'cart_item_option_cart_item_id_fkey',
        'cart_item_option_custom_menu_option_id_fkey',
        'ck_delivery_fee_tier_km',
        'ck_delivery_fee_tier_fee',
        'uq_delivery_fee_tier',
        'delivery_fee_tier_city_id_fkey',
        'ck_platform_payment_method_channel',
        'ck_commission_rule_food',
        'ck_commission_rule_delivery',
        'uq_commission_rule',
        'commission_rule_city_id_fkey',
        'ck_platform_promotion_kind',
        'ck_platform_promotion_name',
        'ck_platform_promotion_percent',
        'ck_platform_promotion_dates',
        'uq_checkout_id_user',
        'uq_checkout_idempotency',
        'ck_checkout_delivery_mode',
        'ck_checkout_requested_for',
        'checkout_payment_method_code_fkey',
        'uq_customer_order_number',
        'fk_customer_order_checkout',
        'ck_customer_order_status',
        'ck_customer_order_prep',
        'ck_customer_order_amounts',
        'ck_customer_order_food_discount',
        'ck_customer_order_delivery_discount',
        'ck_customer_order_food_pct',
        'ck_customer_order_delivery_pct',
        'ck_customer_order_stock_release',
        'ck_customer_order_finances',
        'customer_order_food_platform_promotion_id_fkey',
        'customer_order_delivery_platform_promotion_id_fkey',
        'ck_order_item_type',
        'ck_order_item_meal',
        'ck_order_item_price',
        'ck_order_item_quantity',
        'ck_order_item_kind',
        'order_item_order_id_fkey',
        'ck_order_item_option_price',
        'order_item_option_custom_menu_option_id_fkey',
        'ck_order_event_type',
        'ck_order_event_status_change',
        'order_event_order_id_fkey',
        'uq_courier_company_name',
        'uq_courier_user',
        'fk_courier_user',
        'ck_courier_user_role',
        'ck_courier_commission',
        'ck_courier_location_fields',
        'ck_courier_location',
        'ck_courier_vehicle',
        'courier_company_id_fkey',
        'courier_city_id_fkey',
        'ck_courier_incident_type',
        'ck_courier_incident_note',
        'ck_courier_incident_resolved',
        'ck_courier_incident_dates',
        'delivery_order_id_fkey',
        'delivery_courier_id_fkey',
        'ck_delivery_assignment_status',
        'ck_delivery_assignment',
        'ck_delivery_accepted',
        'ck_delivery_qr_format',
        'ck_delivery_pickup',
        'ck_delivery_delivered',
        'ck_delivery_reviewed',
        'ck_delivery_reviewer',
        'ck_delivery_coords',
        'ck_delivery_distance',
        'ck_delivery_failure_reason',
        'ck_delivery_failure',
        'ck_delivery_failure_resolved',
        'ck_delivery_failure_resolver',
        'ck_payout_account_owner',
        'ck_payout_account_label',
        'ck_payout_account_masked',
        'uq_provider_payout_order',
        'ck_provider_payout_type',
        'ck_provider_payout_amount',
        'ck_provider_payout_pct',
        'ck_provider_payout_paid',
        'ck_provider_payout_dates',
        'provider_payout_payout_account_id_fkey',
        'uq_review_order',
        'ck_review_food_rating',
        'ck_review_delivery_rating',
        'ck_review_comment',
        'ck_review_response',
        'ck_review_moderation',
        'review_order_id_fkey',
        'review_moderated_by_user_id_fkey',
        'uq_review_photo_order',
        'ck_review_photo_order',
        'ck_review_photo_type',
        'ck_review_photo_size',
        'review_photo_review_id_fkey',
        'notification_user_id_fkey',
        'notification_order_id_fkey',
      ]),
    )
  })

  it('los índices únicos parciales y NULLS NOT DISTINCT de la Fase 4 son los de schema.sql', async () => {
    const { dataSource } = database
    const indexes = await dataSource.query<Array<{ indexname: string; indexdef: string }>>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE indexname IN ('uq_customer_address_default', 'uq_cart_item_product', 'uq_cart_item_promotion')
       ORDER BY indexname`,
    )
    expect(indexes.map((row) => row.indexdef.replace(/.* USING btree /, ''))).toEqual([
      '(cart_id, product_id) WHERE (product_id IS NOT NULL)',
      '(cart_id, promotion_id) WHERE (promotion_id IS NOT NULL)',
      '(user_id) WHERE is_default',
    ])
    const [tier] = await dataSource.query<Array<{ def: string }>>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'uq_delivery_fee_tier'`,
    )
    expect(tier.def).toBe('UNIQUE NULLS NOT DISTINCT (city_id, max_km)')
    // Dos tramos globales con el mismo max_km chocan aunque city_id sea NULL.
    await expect(
      dataSource.query(`INSERT INTO delivery_fee_tier (city_id, max_km, fee) VALUES (NULL, 2, 1)`),
    ).rejects.toMatchObject({ driverError: { code: '23505', constraint: 'uq_delivery_fee_tier' } })
  })

  it('el trigger mantiene updated_at en los UPDATE en SQL', async () => {
    const { dataSource } = database
    await dataSource.query(
      `INSERT INTO app_user (email, full_name, role) VALUES ('t@example.com', 'Trigger', 'CUSTOMER')`,
    )
    await dataSource.query(
      `UPDATE app_user SET updated_at = '2000-01-01', full_name = 'Trigger 2' WHERE email = 't@example.com'`,
    )
    const [row] = await dataSource.query<Array<{ recent: boolean }>>(
      `SELECT updated_at > now() - interval '1 minute' AS recent FROM app_user WHERE email = 't@example.com'`,
    )
    expect(row.recent).toBe(true)
    await dataSource.query(`DELETE FROM app_user WHERE email = 't@example.com'`)
  })

  it('los seeds siembran usuarios, restaurantes, horarios y catálogo, y son idempotentes', async () => {
    const { dataSource } = database
    const fastHasher = (plain: string) => Promise.resolve(`$argon2id$test${plain.length}`)

    // 6 restaurantes × 3 servicios; franjas: desayuno 6 días + almuerzo 7 + cena 6 = 19 por restaurante.
    expect(await seedDemoData(dataSource, fastHasher)).toEqual({
      users: demoUsers.length,
      restaurants: demoRestaurants.length,
      services: demoRestaurants.length * 3,
      schedules: demoRestaurants.length * 19,
      products: demoProducts.length,
      promotions: demoPromotions.length,
      customMenuOptions: demoCustomMenuOptions.length,
      addresses: demoAddresses.length,
      carts: demoUsers.filter((user) => user.role === 'CUSTOMER').length,
      courierCompanies: demoCourierCompanies.length,
      couriers: demoCouriers.length,
      payoutAccounts: demoPayoutAccounts.length,
    })
    expect(await seedDemoData(dataSource, fastHasher)).toEqual({
      users: 0,
      restaurants: 0,
      services: 0,
      schedules: 0,
      products: 0,
      promotions: 0,
      customMenuOptions: 0,
      addresses: 0,
      carts: 0,
      courierCompanies: 0,
      couriers: 0,
      payoutAccounts: 0,
    })
    const defaults = await dataSource.query<Array<{ label: string }>>(
      'SELECT label FROM customer_address WHERE is_default',
    )
    expect(defaults).toEqual([{ label: 'Casa' }])
    expect(await count(dataSource, 'SELECT count(*) AS n FROM app_user')).toBe(demoUsers.length)
    expect(await count(dataSource, 'SELECT count(*) AS n FROM city')).toBe(3)
    expect(await count(dataSource, 'SELECT count(*) AS n FROM product_ingredient')).toBe(
      demoProducts.reduce((sum, product) => sum + product.ingredients.length, 0),
    )
    expect(await count(dataSource, 'SELECT count(*) AS n FROM product_allergen')).toBe(
      demoProducts.reduce((sum, product) => sum + product.allergens.length, 0),
    )
  })

  it('el catálogo respeta los CHECK de schema.sql', async () => {
    const { dataSource } = database
    const restaurantId = `(SELECT id FROM restaurant WHERE slug = 'cocina-dona-maria')`
    await expect(
      dataSource.query(
        `INSERT INTO product (restaurant_id, name, meal_service, product_type, price)
         VALUES (${restaurantId}, 'X', 'LUNCH', 'DISH', 0)`,
      ),
    ).rejects.toMatchObject({ driverError: { code: '23514', constraint: 'ck_product_price' } })
    await expect(
      dataSource.query(
        `INSERT INTO promotion (restaurant_id, name, promo_price, starts_on, ends_on)
         VALUES (${restaurantId}, 'Sin datos', 1000, '2026-01-01', '2026-01-02')`,
      ),
    ).rejects.toMatchObject({ driverError: { code: '23514', constraint: 'ck_promotion_kind' } })
  })

  it('el carrito respeta ck_cart_item_kind y una sola dirección principal por cliente', async () => {
    const { dataSource } = database
    await expect(
      dataSource.query(
        `INSERT INTO cart_item (cart_id, item_type, product_id, meal_service, quantity, unit_price)
         SELECT c.id, 'PRODUCT', p.id, 'LUNCH', 1, 1000 FROM cart c, product p LIMIT 1`,
      ),
    ).rejects.toMatchObject({ driverError: { code: '23514', constraint: 'ck_cart_item_kind' } })
    await expect(
      dataSource.query(`UPDATE customer_address SET is_default = true WHERE label = 'Oficina'`),
    ).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'uq_customer_address_default' },
    })
  })

  it('una promoción ligada no puede apuntar al producto de otro restaurante (fk_promotion_product)', async () => {
    const { dataSource } = database
    await expect(
      dataSource.query(
        `INSERT INTO promotion (restaurant_id, product_id, name, promo_price, starts_on, ends_on)
         SELECT r.id, p.id, 'Cruzada', 1000, '2026-01-01', '2026-01-02'
         FROM restaurant r, product p
         WHERE r.slug = 'cocina-dona-maria' AND p.restaurant_id <> r.id LIMIT 1`,
      ),
    ).rejects.toMatchObject({ driverError: { code: '23503', constraint: 'fk_promotion_product' } })
  })

  it('el re-seed respeta las franjas que el restaurante cambió', async () => {
    const { dataSource } = database
    const sundayLunch = `DELETE FROM service_schedule s USING restaurant_service rs, restaurant r
       WHERE s.restaurant_service_id = rs.id AND rs.restaurant_id = r.id
         AND r.slug = 'cocina-dona-maria' AND rs.meal_service = 'LUNCH' AND s.weekday = 0`
    await dataSource.query(sundayLunch)
    await seedDemoData(dataSource, () => Promise.resolve('$argon2id$test'))
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM service_schedule s JOIN restaurant_service rs ON rs.id = s.restaurant_service_id
         JOIN restaurant r ON r.id = rs.restaurant_id
         WHERE r.slug = 'cocina-dona-maria' AND rs.meal_service = 'LUNCH'`,
      ),
    ).toBe(6)
  })

  describe('pedidos (schema.sql §7)', () => {
    const customer = `(SELECT id FROM app_user WHERE email = 'cliente@corrientazo.demo')`
    const restaurant = `(SELECT id FROM restaurant WHERE slug = 'cocina-dona-maria')`
    let checkoutId: string

    /** Inserta un pedido de 30 000 + 4 000 con comisiones 15 % y 10 % (4 500 y 400). */
    const insertOrder = (
      extra: { columns: string; values: string } = { columns: '', values: '' },
    ) =>
      database.dataSource.query<Array<Record<string, string>>>(
        `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
           food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct${extra.columns})
         VALUES ($1, ${customer}, ${restaurant}, 30, 30000, 4000, 15, 10${extra.values})
         RETURNING *`,
        [checkoutId],
      )
    const promotion = async (kind: 'FOOD' | 'DELIVERY') =>
      (
        await database.dataSource.query<Array<{ id: string }>>(
          `INSERT INTO platform_promotion (name, kind, percent, starts_on, ends_on)
           VALUES ('Promo de prueba', $1, 10, '2026-01-01', '2026-12-31') RETURNING id`,
          [kind],
        )
      )[0].id

    beforeAll(async () => {
      ;[{ id: checkoutId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO checkout (user_id, payment_method_code, delivery_mode, idempotency_key)
         VALUES (${customer}, 'WOMPI', 'ASAP', gen_random_uuid()) RETURNING id`,
      )
    })

    it('las columnas generadas calculan total, comisiones y netos como settlementFor', async () => {
      const food = await promotion('FOOD')
      const [order] = await insertOrder({
        columns: ', food_platform_promotion_id, food_discount_amount',
        values: `, '${food}', 3000`,
      })
      expect(order).toMatchObject({
        order_number: expect.stringMatching(/^COR-1\d{3,}$/),
        status: 'PENDING',
        version: 1,
        total_amount: '31000',
        food_commission_amount: '4500',
        delivery_commission_amount: '400',
        restaurant_net_amount: '25500', // el descuento no toca el neto del proveedor
        courier_net_amount: '3600',
      })
      await expect(
        database.dataSource.query(`UPDATE customer_order SET total_amount = 1 WHERE id = $1`, [
          order.id,
        ]),
      ).rejects.toMatchObject({ driverError: { code: '428C9' } }) // columna generada
    })

    it('un descuento mayor que la comisión, o sin promoción, se rechaza', async () => {
      const food = await promotion('FOOD')
      const delivery = await promotion('DELIVERY')
      const cases: Array<[string, string, string]> = [
        [
          ', food_platform_promotion_id, food_discount_amount',
          `, '${food}', 4501`,
          'ck_customer_order_food_discount',
        ],
        [', food_discount_amount', ', 100', 'ck_customer_order_food_discount'],
        [', food_platform_promotion_id', `, '${food}'`, 'ck_customer_order_food_discount'],
        [
          ', delivery_platform_promotion_id, delivery_discount_amount',
          `, '${delivery}', 401`,
          'ck_customer_order_delivery_discount',
        ],
        [', delivery_discount_amount', ', -1', 'ck_customer_order_delivery_discount'],
      ]
      for (const [columns, values, constraint] of cases) {
        await expect(insertOrder({ columns, values })).rejects.toMatchObject({
          driverError: { code: '23514', constraint },
        })
      }
      // El límite exacto cabe: la comisión entera financia el descuento.
      await expect(
        insertOrder({
          columns: ', delivery_platform_promotion_id, delivery_discount_amount',
          values: `, '${delivery}', 400`,
        }),
      ).resolves.toHaveLength(1)
    })

    it('stock_released_at solo en REJECTED o CANCELLED; un pedido no cambia de cliente', async () => {
      await expect(
        insertOrder({ columns: ', stock_released_at', values: ', now()' }),
      ).rejects.toMatchObject({
        driverError: { code: '23514', constraint: 'ck_customer_order_stock_release' },
      })
      await expect(
        database.dataSource.query(
          `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
             food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct)
           VALUES ($1, (SELECT id FROM app_user WHERE email = 'laura@corrientazo.demo'), ${restaurant},
             30, 1000, 0, 15, 10)`,
          [checkoutId],
        ),
      ).rejects.toMatchObject({
        driverError: { code: '23503', constraint: 'fk_customer_order_checkout' },
      })
    })

    it('order_event y commission_rule son de solo inserción', async () => {
      const [order] = await insertOrder()
      await database.dataSource.query(
        `INSERT INTO order_event (order_id, event_type, to_status, description)
         VALUES ($1, 'CREATED', 'PENDING', 'Pedido creado')`,
        [order.id],
      )
      for (const statement of [
        `UPDATE order_event SET description = 'x' WHERE order_id = '${order.id}'`,
        `DELETE FROM order_event WHERE order_id = '${order.id}'`,
        `UPDATE commission_rule SET food_commission_pct = 1`,
        `DELETE FROM commission_rule`,
      ]) {
        await expect(database.dataSource.query(statement)).rejects.toMatchObject({
          driverError: { code: '23001' }, // restrict_violation
        })
      }
      await expect(
        database.dataSource.query(
          `INSERT INTO order_event (order_id, event_type, description) VALUES ($1, 'STATUS_CHANGED', 'x')`,
          [order.id],
        ),
      ).rejects.toMatchObject({
        driverError: { code: '23514', constraint: 'ck_order_event_status_change' },
      })
    })

    it('una sola regla global por fecha (NULLS NOT DISTINCT) y los índices DESC de schema.sql', async () => {
      const [rule] = await database.dataSource.query<Array<{ def: string }>>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'uq_commission_rule'`,
      )
      expect(rule.def).toBe('UNIQUE NULLS NOT DISTINCT (city_id, effective_from)')
      await expect(
        database.dataSource.query(
          `INSERT INTO commission_rule (city_id, food_commission_pct, delivery_commission_pct, effective_from)
           VALUES (NULL, 1, 1, '2026-01-01T00:00:00-05:00')`,
        ),
      ).rejects.toMatchObject({ driverError: { code: '23505', constraint: 'uq_commission_rule' } })
      const indexes = await database.dataSource.query<Array<{ indexdef: string }>>(
        `SELECT indexdef FROM pg_indexes WHERE indexname IN
           ('ix_checkout_user', 'ix_customer_order_customer', 'ix_customer_order_restaurant',
            'ix_customer_order_status')
         ORDER BY indexname`,
      )
      expect(indexes.map((row) => row.indexdef.replace(/.* USING btree /, ''))).toEqual([
        '(user_id, created_at DESC)',
        '(customer_id, created_at DESC)',
        '(restaurant_id, status, created_at DESC)',
        '(status, created_at DESC)',
      ])
      const [current] = await database.dataSource.query<Array<{ n: string }>>(
        `SELECT count(*) AS n FROM v_current_commission_rule WHERE delivery_commission_pct = 10`,
      )
      expect(Number(current.n)).toBe(3) // una fila por ciudad, con la regla global
    })
  })

  describe('logística (schema.sql §8)', () => {
    const courier = `(SELECT id FROM courier WHERE phone = '3000000001')`
    const q = (sql: string) => database.dataSource.query(sql)
    const rejects = (sql: string, constraint: string) =>
      expect(q(sql)).rejects.toMatchObject({ driverError: { constraint } })
    let orderId: string

    beforeAll(async () => {
      const [checkout] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO checkout (user_id, payment_method_code, delivery_mode, idempotency_key)
         SELECT id, 'WOMPI', 'ASAP', gen_random_uuid() FROM app_user
         WHERE email = 'cliente@corrientazo.demo' RETURNING id`,
      )
      ;[{ id: orderId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
           food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct)
         SELECT $1, c.user_id, r.id, 30, 30000, 4000, 15, 10
         FROM checkout c, restaurant r WHERE c.id = $1 AND r.slug = 'cocina-dona-maria'
         RETURNING id`,
        [checkout.id],
      )
      await q(
        `INSERT INTO delivery (order_id, city_id, address_label, address_line, sector, distance_km)
         SELECT '${orderId}', city_id, 'Casa', 'Cra 1', 'Centro', 1.5 FROM restaurant
         WHERE slug = 'cocina-dona-maria'`,
      )
    })

    it('la asignación, la recogida, la entrega y la corroboración siguen el orden de los CHECK', async () => {
      const where = `WHERE order_id = '${orderId}'`
      await rejects(
        `UPDATE delivery SET assignment_status = 'ASSIGNED' ${where}`,
        'ck_delivery_assignment',
      )
      await rejects(
        `UPDATE delivery SET courier_id = ${courier}, assignment_status = 'ACCEPTED' ${where}`,
        'ck_delivery_accepted',
      )
      await rejects(`UPDATE delivery SET pickup_qr_token = 'ABC' ${where}`, 'ck_delivery_qr_format')
      await q(
        `UPDATE delivery SET courier_id = ${courier}, assignment_status = 'ASSIGNED' ${where}`,
      )
      await rejects(`UPDATE delivery SET picked_up_at = now() ${where}`, 'ck_delivery_pickup')
      await rejects(`UPDATE delivery SET delivered_at = now() ${where}`, 'ck_delivery_delivered')
      await rejects(
        `UPDATE delivery SET reviewed_at = now(), reviewed_by_user_id = (SELECT id FROM app_user
           WHERE email = 'admin@corrientazo.demo') ${where}`,
        'ck_delivery_reviewed',
      )
      await rejects(
        `UPDATE delivery SET failure_reason = 'REFUSED' ${where}`,
        'ck_delivery_failure',
      )
      await rejects(`UPDATE delivery SET distance_km = -1 ${where}`, 'ck_delivery_distance')
      const token = 'a'.repeat(40)
      await q(
        `UPDATE delivery SET assignment_status = 'ACCEPTED', accepted_at = now(),
           pickup_qr_token = '${token}', delivery_qr_token = '${token}', picked_up_at = now(),
           delivered_at = now() ${where}`,
      )
    })

    it('la ubicación se guarda completa o no se guarda', async () => {
      await rejects(
        `UPDATE courier SET current_latitude = 4.5, current_longitude = NULL WHERE id = ${courier}`,
        'ck_courier_location',
      )
      await rejects(
        `UPDATE courier SET current_latitude = 4.5, current_longitude = -75.6,
           location_updated_at = NULL WHERE id = ${courier}`,
        'ck_courier_location_fields',
      )
      await rejects(
        `UPDATE courier SET location_accuracy_m = -1 WHERE id = ${courier}`,
        'ck_courier_location_fields',
      )
    })

    it('una novedad desconecta, solo hay una abierta y con ella no se puede conectar', async () => {
      await q(`UPDATE courier SET available = true WHERE id = ${courier}`)
      await q(
        `INSERT INTO courier_incident (courier_id, incident_type, note)
         VALUES (${courier}, 'ACCIDENT', 'Choque leve')`,
      )
      const [row] = await database.dataSource.query<Array<{ available: boolean }>>(
        `SELECT available FROM courier WHERE id = ${courier}`,
      )
      expect(row.available).toBe(false)
      await expect(
        q(`UPDATE courier SET available = true WHERE id = ${courier}`),
      ).rejects.toMatchObject({ driverError: { code: '23514' } })
      await rejects(
        `INSERT INTO courier_incident (courier_id, incident_type, note)
         VALUES (${courier}, 'OTHER', 'Segunda novedad')`,
        'uq_courier_incident_open',
      )
      await rejects(
        `INSERT INTO courier_incident (courier_id, incident_type, note) VALUES (${courier}, 'OTHER', ' ab ')`,
        'ck_courier_incident_note',
      )
      await q(
        `UPDATE courier_incident SET resolved_at = now(),
           resolved_by_user_id = (SELECT user_id FROM courier WHERE id = ${courier})
         WHERE courier_id = ${courier}`,
      )
      await q(`UPDATE courier SET available = true WHERE id = ${courier}`)
      const [index] = await database.dataSource.query<Array<{ indexdef: string }>>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_courier_incident_courier'`,
      )
      expect(index.indexdef).toMatch(/\(courier_id, reported_at DESC\)$/)
    })
  })

  describe('pagos (schema.sql §9)', () => {
    const q = (sql: string) => database.dataSource.query(sql)
    const rejects = (sql: string, constraint: string) =>
      expect(q(sql)).rejects.toMatchObject({ driverError: { constraint } })
    let orderId: string
    let checkoutId: string

    beforeAll(async () => {
      ;[{ id: checkoutId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO checkout (user_id, payment_method_code, delivery_mode, idempotency_key)
         SELECT id, 'WOMPI', 'ASAP', gen_random_uuid() FROM app_user
         WHERE email = 'cliente@corrientazo.demo' RETURNING id`,
      )
      ;[{ id: orderId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
           food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct)
         SELECT $1, c.user_id, r.id, 30, 12000, 3000, 15, 10
         FROM checkout c, restaurant r WHERE c.id = $1 AND r.slug = 'cocina-dona-maria'
         RETURNING id`,
        [checkoutId],
      )
    })

    it('order_payment: un concepto por pedido y estados válidos', async () => {
      await q(`INSERT INTO order_payment (order_id, concept) VALUES ('${orderId}', 'FOOD')`)
      await rejects(
        `INSERT INTO order_payment (order_id, concept) VALUES ('${orderId}', 'FOOD')`,
        'uq_order_payment',
      )
      await rejects(
        `INSERT INTO order_payment (order_id, concept) VALUES ('${orderId}', 'TIP')`,
        'ck_order_payment_concept',
      )
      await rejects(
        `UPDATE order_payment SET status = 'CANCELLED' WHERE order_id = '${orderId}'`,
        'ck_order_payment_status',
      )
    })

    it('payment_transaction: monto, moneda, tipo, idempotencia, referencia y corroboración', async () => {
      const insert = (columns: string, values: string) =>
        q(
          `INSERT INTO payment_transaction (checkout_id, transaction_type, gateway, idempotency_key,
             amount${columns}) VALUES ('${checkoutId}', 'CHARGE', 'WOMPI', gen_random_uuid(),
             15000${values})`,
        )
      await insert('', '')
      await insert('', '') // dos sin referencia: el índice único es parcial
      await expect(
        q(`INSERT INTO payment_transaction (checkout_id, transaction_type, gateway, idempotency_key,
             amount) VALUES ('${checkoutId}', 'CHARGE', 'WOMPI', gen_random_uuid(), 0)`),
      ).rejects.toMatchObject({ driverError: { constraint: 'ck_payment_transaction_amount' } })
      await expect(insert(', currency', ", 'cop'")).rejects.toMatchObject({
        driverError: { constraint: 'ck_payment_transaction_currency' },
      })
      await expect(
        q(`INSERT INTO payment_transaction (checkout_id, transaction_type, gateway, idempotency_key,
             amount) VALUES ('${checkoutId}', 'PAYOUT', 'WOMPI', gen_random_uuid(), 1)`),
      ).rejects.toMatchObject({ driverError: { constraint: 'ck_payment_transaction_type' } })
      await insert(', gateway_reference', ", 'REF-1'")
      await expect(insert(', gateway_reference', ", 'REF-1'")).rejects.toMatchObject({
        driverError: { constraint: 'uq_payment_transaction_gateway_ref' },
      })
      await expect(insert(', status', ", 'REFUNDED'")).rejects.toMatchObject({
        driverError: { constraint: 'ck_payment_transaction_status' },
      })
      await expect(
        insert(
          ', confirmed_by_user_id',
          ", (SELECT id FROM app_user WHERE email = 'admin@corrientazo.demo')",
        ),
      ).rejects.toMatchObject({ driverError: { constraint: 'ck_payment_transaction_confirmed' } })
      const [key] = await database.dataSource.query<Array<{ idempotency_key: string }>>(
        `SELECT idempotency_key FROM payment_transaction LIMIT 1`,
      )
      await expect(
        q(`INSERT INTO payment_transaction (checkout_id, transaction_type, gateway, idempotency_key,
             amount) VALUES ('${checkoutId}', 'CHARGE', 'WOMPI', '${key.idempotency_key}', 1)`),
      ).rejects.toMatchObject({ driverError: { constraint: 'uq_payment_transaction_idempotency' } })
    })
  })

  describe('liquidaciones (schema.sql §9)', () => {
    const q = (sql: string, params: unknown[] = []) => database.dataSource.query(sql, params)
    const rejects = (sql: string, constraint: string, params: unknown[] = []) =>
      expect(q(sql, params)).rejects.toMatchObject({ driverError: { constraint } })
    const restaurant = (slug: string) => `(SELECT id FROM restaurant WHERE slug = '${slug}')`
    const admin = `(SELECT id FROM app_user WHERE email = 'admin@corrientazo.demo')`
    let orderId: string
    let accountId: string

    beforeAll(async () => {
      const [{ id: checkoutId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO checkout (user_id, payment_method_code, delivery_mode, idempotency_key)
         SELECT id, 'WOMPI', 'ASAP', gen_random_uuid() FROM app_user
         WHERE email = 'cliente@corrientazo.demo' RETURNING id`,
      )
      ;[{ id: orderId }] = await database.dataSource.query<Array<{ id: string }>>(
        `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
           food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct)
         SELECT $1, c.user_id, r.id, 30, 12000, 3000, 15, 10
         FROM checkout c, restaurant r WHERE c.id = $1 AND r.slug = 'cocina-dona-maria'
         RETURNING id`,
        [checkoutId],
      )
      ;[{ id: accountId }] = await database.dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM payout_account WHERE restaurant_id = ${restaurant('cocina-dona-maria')}`,
      )
    })

    it('payout_account: un dueño, etiqueta, cuenta enmascarada y una sola activa', async () => {
      const other = restaurant('fogon-abuela')
      const insert = (owner: string, label: string, masked: string) =>
        `INSERT INTO payout_account (restaurant_id, courier_id, beneficiary_label, destination_masked)
         VALUES (${owner}, '${label}', '${masked}')`
      await rejects(insert(`${other}, NULL`, 'X', '1234567890'), 'ck_payout_account_masked')
      await rejects(insert(`${other}, NULL`, ' ', '••••1'), 'ck_payout_account_label')
      await rejects(insert('NULL, NULL', 'X', '••••1'), 'ck_payout_account_owner')
      await rejects(
        insert(`${other}, (SELECT id FROM courier LIMIT 1)`, 'X', '••••1'),
        'ck_payout_account_owner',
      )
      await q(insert(`${other}, NULL`, 'X', 'Banco ****1234'))
      await rejects(
        insert(`${other}, NULL`, 'Y', '••••5678'),
        'uq_payout_account_active_restaurant',
      )
      await q(`UPDATE payout_account SET active = false WHERE restaurant_id = ${other}`)
      await q(insert(`${other}, NULL`, 'Y', '••••5678'))
      await q(`DELETE FROM payout_account WHERE restaurant_id = ${other}`)
    })

    it('provider_payout: uno por proveedor y pedido, montos, pago completo y referencia única', async () => {
      const insert = (type: string, amount: number, pct = 15) =>
        q(
          `INSERT INTO provider_payout (order_id, beneficiary_type, payout_account_id,
             beneficiary_label, destination_masked, amount, commission_pct, commission_amount,
             authorized_by_user_id)
           VALUES ($1, $2, $3, 'X', '••••1', $4, $5, 0, ${admin}) RETURNING id`,
          [orderId, type, accountId, amount, pct],
        ) as Promise<Array<{ id: string }>>
      await expect(insert('RESTAURANT', 0)).rejects.toMatchObject({
        driverError: { constraint: 'ck_provider_payout_amount' },
      })
      await expect(insert('PLATFORM', 1)).rejects.toMatchObject({
        driverError: { constraint: 'ck_provider_payout_type' },
      })
      await expect(insert('RESTAURANT', 1, 101)).rejects.toMatchObject({
        driverError: { constraint: 'ck_provider_payout_pct' },
      })
      const [{ id: first }] = await insert('RESTAURANT', 10200)
      await expect(insert('RESTAURANT', 10200)).rejects.toMatchObject({
        driverError: { constraint: 'uq_provider_payout_order' },
      })
      const [{ id: second }] = await insert('COURIER', 2700)
      await rejects(
        `UPDATE provider_payout SET wompi_reference = 'REF-A' WHERE id = $1`,
        'ck_provider_payout_paid',
        [first],
      )
      await rejects(
        `UPDATE provider_payout SET wompi_reference = 'REF-A', paid_at = authorized_at - interval '1 minute',
           paid_by_user_id = ${admin} WHERE id = $1`,
        'ck_provider_payout_dates',
        [first],
      )
      const pay = `UPDATE provider_payout SET wompi_reference = $2, paid_at = now(),
        paid_by_user_id = ${admin} WHERE id = $1`
      await q(pay, [first, 'REF-A'])
      await rejects(pay, 'uq_provider_payout_wompi_ref', [second, 'ref-a'])
      const [index] = await database.dataSource.query<Array<{ indexdef: string }>>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_provider_payout_wompi_ref'`,
      )
      expect(index.indexdef).toContain(
        '(lower((wompi_reference)::text)) WHERE (wompi_reference IS NOT NULL)',
      )
      await q('DELETE FROM provider_payout WHERE order_id = $1', [orderId])
    })
  })

  describe('reseñas y notificaciones (schema.sql §10 a §12)', () => {
    const q = <T = unknown>(sql: string, params: unknown[] = []) =>
      database.dataSource.query<T>(sql, params)
    const rejects = (sql: string, constraint: string, params: unknown[] = []) =>
      expect(q(sql, params)).rejects.toMatchObject({ driverError: { constraint } })
    const admin = `(SELECT id FROM app_user WHERE email = 'admin@corrientazo.demo')`
    let orderId: string
    let restaurantId: string

    beforeAll(async () => {
      const [{ id: checkoutId }] = await q<Array<{ id: string }>>(
        `INSERT INTO checkout (user_id, payment_method_code, delivery_mode, idempotency_key)
         SELECT id, 'WOMPI', 'ASAP', gen_random_uuid() FROM app_user
         WHERE email = 'laura@corrientazo.demo' RETURNING id`,
      )
      ;[{ id: orderId, restaurant_id: restaurantId }] = await q<
        Array<{ id: string; restaurant_id: string }>
      >(
        `INSERT INTO customer_order (checkout_id, customer_id, restaurant_id, prep_estimate_minutes,
           food_subtotal, delivery_fee, food_commission_pct, delivery_commission_pct)
         SELECT $1, c.user_id, r.id, 30, 12000, 3000, 15, 10
         FROM checkout c, restaurant r WHERE c.id = $1 AND r.slug = 'fogon-abuela'
         RETURNING id, restaurant_id`,
        [checkoutId],
      )
    })

    it('review: calificaciones 1-5, comentario, respuesta y moderación completas, una por pedido', async () => {
      const insert = (food: number, delivery: number, comment: string, extra = '', values = '') =>
        `INSERT INTO review (order_id, food_rating, delivery_rating, comment${extra})
         VALUES ('${orderId}', ${food}, ${delivery}, '${comment}'${values}) RETURNING id`
      await rejects(insert(0, 5, 'x'), 'ck_review_food_rating')
      await rejects(insert(5, 6, 'x'), 'ck_review_delivery_rating')
      await rejects(insert(5, 5, '   '), 'ck_review_comment')
      await rejects(insert(5, 5, 'x', ', restaurant_response', ", 'Gracias'"), 'ck_review_response')
      await rejects(insert(5, 5, 'x', ', moderated_at', ', now()'), 'ck_review_moderation')
      const [{ id }] = await q<Array<{ id: string }>>(insert(4, 5, 'Rico'))
      await rejects(insert(5, 5, 'Otra'), 'uq_review_order')

      await rejects(
        `INSERT INTO review_photo (review_id, sort_order, storage_key, content_type, size_bytes)
         VALUES ($1, 4, 'k', 'image/png', 10)`,
        'ck_review_photo_order',
        [id],
      )
      await rejects(
        `INSERT INTO review_photo (review_id, sort_order, storage_key, content_type, size_bytes)
         VALUES ($1, 1, 'k', 'image/gif', 10)`,
        'ck_review_photo_type',
        [id],
      )
      await rejects(
        `INSERT INTO review_photo (review_id, sort_order, storage_key, content_type, size_bytes)
         VALUES ($1, 1, 'k', 'image/png', 8388609)`,
        'ck_review_photo_size',
        [id],
      )
      const photo = `INSERT INTO review_photo (review_id, sort_order, storage_key, content_type,
        size_bytes) VALUES ($1, 1, 'k', 'image/png', 8388608)`
      await q(photo, [id])
      await rejects(photo, 'uq_review_photo_order', [id])

      // La vista solo cuenta las visibles.
      const rating = async () =>
        (
          await q<Array<{ food: string; delivery: string; n: string }>>(
            `SELECT food_rating_avg AS food, delivery_rating_avg AS delivery, review_count AS n
             FROM v_restaurant_rating WHERE restaurant_id = $1`,
            [restaurantId],
          )
        )[0]
      expect(await rating()).toEqual({ food: '4.0', delivery: '5.0', n: '1' })
      await q(
        `UPDATE review SET hidden = true, moderated_at = now(), moderated_by_user_id = ${admin}
         WHERE id = $1`,
        [id],
      )
      expect(await rating()).toBeUndefined()

      // Borrar la reseña borra sus fotos (ON DELETE CASCADE).
      await q('DELETE FROM review WHERE id = $1', [id])
      const [{ n }] = await q<Array<{ n: string }>>(
        'SELECT count(*) AS n FROM review_photo WHERE review_id = $1',
        [id],
      )
      expect(Number(n)).toBe(0)
    })

    it('notification: índices de schema.sql (created_at DESC y no leídas) y FK al pedido', async () => {
      const indexes = await q<Array<{ indexname: string; indexdef: string }>>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'notification'
           AND indexname LIKE 'ix_%' ORDER BY indexname`,
      )
      expect(
        indexes.map((row) => [row.indexname, row.indexdef.replace(/.* USING btree /, '')]),
      ).toEqual([
        ['ix_notification_order', '(order_id) WHERE (order_id IS NOT NULL)'],
        ['ix_notification_unread', '(user_id) WHERE (read_at IS NULL)'],
        ['ix_notification_user', '(user_id, created_at DESC)'],
      ])
      await rejects(
        `INSERT INTO notification (user_id, order_id, message)
         SELECT id, gen_random_uuid(), 'x' FROM app_user WHERE email = 'laura@corrientazo.demo'`,
        'notification_order_id_fkey',
      )
    })
  })

  it('la FK compuesta por rol impide quitarle el rol RESTAURANT al dueño (ADR-16)', async () => {
    await expect(
      database.dataSource.query(
        `UPDATE app_user SET role = 'CUSTOMER' WHERE email = 'restaurante@corrientazo.demo'`,
      ),
    ).rejects.toMatchObject({ driverError: { code: '23503', constraint: 'fk_restaurant_owner' } })
  })

  it('las contraseñas sembradas con el hasher por defecto son argon2id', async () => {
    const { dataSource } = database
    await dataSource.query(`DELETE FROM app_user WHERE email = 'admin@corrientazo.demo'`)
    await seedDemoData(dataSource)
    const [admin] = await dataSource.query<Array<{ password_hash: string }>>(
      `SELECT password_hash FROM app_user WHERE email = 'admin@corrientazo.demo'`,
    )
    expect(admin.password_hash).toMatch(/^\$argon2id\$/)
  })

  it('el down de una migración de datos no borra datos de referencia en uso', async () => {
    // Hay opciones del menú sembradas que usan los grupos: la FK frena el DELETE. Se ejecuta el
    // down en una transacción aparte, como lo haría el CLI, y se revierte.
    const runner = database.dataSource.createQueryRunner()
    await runner.startTransaction()
    try {
      await expect(new ReferenceMenuOptionGroups1798126800000().down(runner)).rejects.toMatchObject(
        { driverError: { code: '23503' } },
      )
    } finally {
      await runner.rollbackTransaction()
      await runner.release()
    }
    expect(await count(database.dataSource, 'SELECT count(*) AS n FROM menu_option_group')).toBe(23)
  })

  it('los pedidos de demostración (npm run seed) son coherentes e idempotentes', async () => {
    const { dataSource } = database
    expect(await seedDemoOrders(dataSource)).toBe(3)
    expect(await seedDemoOrders(dataSource)).toBe(0)
    // La reseña de createSeed() (rv3) en el pedido entregado y avisos coherentes, sin duplicar.
    const [reputation] = await dataSource.query<Array<{ reviews: number; notifications: number }>>(
      `SELECT (SELECT count(*)::int FROM review WHERE order_id = $1) AS reviews,
         (SELECT count(*)::int FROM notification WHERE order_id = ANY($2::uuid[])) AS notifications`,
      [
        demoId('o-delivered'),
        ['o-delivered', 'o-preparing', 'o-pending-payment'].map((key) => demoId(key)),
      ],
    )
    // D-15: el pedido pendiente de pago aún no le avisa al restaurante (7, no 8).
    expect(reputation).toEqual({ reviews: 1, notifications: 7 })
    const rows = await dataSource.query<
      Array<{ status: string; charge: string; total: string; payments: string[] }>
    >(
      `SELECT o.status, t.status AS charge, (t.amount = o.total_amount)::text AS total,
         array_agg(op.status ORDER BY op.concept) AS payments
       FROM customer_order o
       JOIN payment_transaction t ON t.checkout_id = o.checkout_id AND t.transaction_type = 'CHARGE'
       JOIN order_payment op ON op.order_id = o.id
       WHERE o.id = ANY($1::uuid[])
       GROUP BY o.status, t.status, t.amount, o.total_amount ORDER BY o.status`,
      [['o-delivered', 'o-preparing', 'o-pending-payment'].map((key) => demoId(key))],
    )
    expect(rows).toEqual([
      {
        status: 'DELIVERED',
        charge: 'APPROVED',
        total: 'true',
        payments: ['APPROVED', 'APPROVED'],
      },
      { status: 'PENDING', charge: 'PENDING', total: 'true', payments: ['PENDING', 'PENDING'] },
      {
        status: 'PREPARING',
        charge: 'APPROVED',
        total: 'true',
        payments: ['APPROVED', 'APPROVED'],
      },
    ])
  })

  it('el pedido entregado de demostración está listo para liquidar, como demoPayableOrder', async () => {
    const [row] = await database.dataSource.query<
      Array<{
        posted: boolean
        reviewed: boolean
        reviewer: string
        payouts: number
        event: number
      }>
    >(
      `SELECT o.finances_posted_at IS NOT NULL AS posted, d.reviewed_at >= d.delivered_at AS reviewed,
         u.email::text AS reviewer,
         (SELECT count(*)::int FROM provider_payout p WHERE p.order_id = o.id) AS payouts,
         (SELECT count(*)::int FROM order_event e
          WHERE e.order_id = o.id AND e.event_type = 'DELIVERY_REVIEWED') AS event
       FROM customer_order o JOIN delivery d ON d.order_id = o.id
       JOIN app_user u ON u.id = d.reviewed_by_user_id WHERE o.id = $1`,
      [demoId('o-delivered')],
    )
    expect(row).toEqual({
      posted: true,
      reviewed: true,
      reviewer: 'admin@corrientazo.demo',
      payouts: 0,
      event: 1,
    })
    const accounts = await database.dataSource.query<Array<{ owner: string; masked: string }>>(
      `SELECT coalesce(r.name, cu.full_name) AS owner, a.destination_masked AS masked
       FROM payout_account a LEFT JOIN restaurant r ON r.id = a.restaurant_id
       LEFT JOIN courier c ON c.id = a.courier_id LEFT JOIN app_user cu ON cu.id = c.user_id
       WHERE a.active ORDER BY masked`,
    )
    expect(accounts).toEqual([
      { owner: 'Cocina de Doña María', masked: 'Cuenta demo ••••1234' },
      { owner: 'Juan David', masked: 'Cuenta demo ••••5678' },
    ])
  })

  it('el down de todas las migraciones deja la base de datos limpia', async () => {
    const { dataSource } = database
    // Sin datos de demostración (TRUNCATE en cascada desde los usuarios), como en una BD nueva.
    await dataSource.query('TRUNCATE app_user CASCADE')

    const undo = async (times: number) => {
      for (let i = 0; i < times; i++) await dataSource.undoLastMigration()
    }
    await undo(2) // ContactDuringDeliveryTriggers, ContactDuringDelivery
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_class
         WHERE relname IN ('order_chat_message', 'order_chat_read', 'delivery_call_attempt')`,
      ),
    ).toBe(0)
    await undo(2) // AssignmentRejectionTriggers, AssignmentRejections
    expect(
      await count(
        dataSource,
        "SELECT count(*) AS n FROM pg_class WHERE relname = 'delivery_assignment_rejection'",
      ),
    ).toBe(0)
    await undo(2) // ReviewsNotificationsTriggers, ReviewsNotificationsSchema
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_class
         WHERE relname IN ('review', 'review_photo', 'notification', 'v_restaurant_rating')`,
      ),
    ).toBe(0)
    await undo(2) // FinanceTriggers, FinanceSchema
    expect(
      await count(
        dataSource,
        "SELECT count(*) AS n FROM pg_class WHERE relname IN ('payout_account', 'provider_payout')",
      ),
    ).toBe(0)
    await undo(2) // PaymentsTriggers, PaymentsSchema
    expect(
      await count(
        dataSource,
        "SELECT count(*) AS n FROM pg_class WHERE relname IN ('order_payment', 'payment_transaction')",
      ),
    ).toBe(0)
    await undo(2) // LogisticsTriggers, LogisticsSchema
    expect(
      await count(dataSource, "SELECT count(*) AS n FROM pg_class WHERE relname = 'delivery'"),
    ).toBe(0)
    expect(
      await count(dataSource, "SELECT count(*) AS n FROM pg_proc WHERE proname LIKE 'fn_courier%'"),
    ).toBe(0)
    await undo(4) // ReferencePlatformConfig, OrderingTriggers, OrderingSchema, OrderingSequences
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_class WHERE relname = 'order_number_seq'`,
      ),
    ).toBe(0)
    expect(await count(dataSource, `SELECT count(*) AS n FROM typeorm_metadata`)).toBe(0)
    await undo(1) // ReferenceDeliveryFeeTiers
    expect(await count(dataSource, 'SELECT count(*) AS n FROM delivery_fee_tier')).toBe(0)
    await undo(3) // CustomerAccountTriggers, CustomerAccountSchema, ReferenceMenuOptionGroups
    expect(await count(dataSource, 'SELECT count(*) AS n FROM menu_option_group')).toBe(0)
    await undo(3) // CatalogTriggers, CatalogSchema, ReferenceCities
    expect(await count(dataSource, 'SELECT count(*) AS n FROM city')).toBe(0)
    await undo(projectMigrations.length - 23)

    expect(await tables(dataSource)).toEqual([])
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'`,
      ),
    ).toBe(0)
    expect(
      await count(dataSource, `SELECT count(*) AS n FROM pg_extension WHERE extname = 'citext'`),
    ).toBe(0)
    expect(await count(dataSource, 'SELECT count(*) AS n FROM typeorm_migrations')).toBe(0)

    await dataSource.runMigrations()
    expect(await tables(dataSource)).toEqual(EXPECTED_TABLES)
  })
})
