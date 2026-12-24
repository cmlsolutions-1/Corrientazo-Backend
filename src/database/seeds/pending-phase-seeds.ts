import type { EntityManager } from 'typeorm'
import {
  DEFAULT_COURIER_COMMISSION_PCT,
  DEFAULT_RESTAURANT_COMMISSION_PCT,
  demoCourierCompanies,
  demoCouriers,
  demoProducts,
  demoRestaurants,
  demoServiceSchedules,
} from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './seed-demo-data.js'

/**
 * Seeds de fases futuras (restaurantes, horarios, catálogo y domiciliarios). **No se ejecutan**:
 * sus tablas todavía no existen. Cada fase que cree esas entidades los incorpora a
 * `seedDemoData()` (y ajusta el SQL a sus columnas reales). Ver demo-data.ts.
 */

const cityOf = (cityIds: Map<string, string>, name: string): string => {
  const id = cityIds.get(name)
  if (!id) throw new Error(`La ciudad "${name}" no existe: ¿se aplicaron las migraciones?`)
  return id
}

export async function loadCityIds(manager: EntityManager): Promise<Map<string, string>> {
  const rows: Array<{ id: string; name: string }> = await manager.query('SELECT id, name FROM city')
  return new Map(rows.map((row) => [row.name, row.id]))
}

export async function seedRestaurants(
  manager: EntityManager,
  cityIds: Map<string, string>,
): Promise<number> {
  let inserted = 0
  for (const r of demoRestaurants) {
    inserted += await insert(
      manager,
      `INSERT INTO restaurant (id, owner_user_id, city_id, name, slug, description, public_sector,
         operational_address, latitude, longitude, image_url, min_notice_minutes,
         max_schedule_days, capacity_per_slot, service_commission_pct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(r.key),
        demoId(r.ownerKey),
        cityOf(cityIds, r.city),
        r.name,
        r.slug,
        r.description,
        r.sector,
        r.operationalAddress,
        r.latitude,
        r.longitude,
        r.imageUrl,
        r.minNoticeMinutes,
        r.maxScheduleDays,
        r.capacityPerSlot,
        DEFAULT_RESTAURANT_COMMISSION_PCT,
      ],
    )
  }
  return inserted
}

export async function seedServices(
  manager: EntityManager,
): Promise<{ services: number; schedules: number }> {
  let services = 0
  let schedules = 0
  for (const r of demoRestaurants) {
    for (const schedule of demoServiceSchedules) {
      const serviceId = demoId(`${r.key}-${schedule.mealService}`)
      services += await insert(
        manager,
        `INSERT INTO restaurant_service (id, restaurant_id, meal_service)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
        [serviceId, demoId(r.key), schedule.mealService],
      )
      for (const weekday of schedule.weekdays) {
        schedules += await insert(
          manager,
          `INSERT INTO service_schedule (id, restaurant_service_id, weekday, opens_at, closes_at)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
          [
            demoId(`${r.key}-${schedule.mealService}-${weekday}`),
            serviceId,
            weekday,
            schedule.opensAt,
            schedule.closesAt,
          ],
        )
      }
    }
  }
  return { services, schedules }
}

export async function seedProducts(manager: EntityManager): Promise<number> {
  const allergenIds = await upsertAllergens(manager)
  let inserted = 0
  for (const p of demoProducts) {
    const productId = demoId(p.key)
    const created = await insert(
      manager,
      `INSERT INTO product (id, restaurant_id, name, description, image_url, meal_service,
         product_type, price, stock, prep_minutes, sold_out)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        productId,
        demoId(p.restaurantKey),
        p.name,
        p.description,
        p.imageUrl,
        p.mealService,
        p.productType,
        p.price.toString(),
        p.stock,
        p.prepMinutes,
        p.soldOut,
      ],
    )
    inserted += created
    // Los ingredientes y alérgenos solo se siembran con el producto: si ya existía, se
    // respeta lo que se haya editado.
    if (!created) continue
    for (const [index, name] of p.ingredients.entries()) {
      await manager.query(
        'INSERT INTO product_ingredient (product_id, sort_order, name) VALUES ($1, $2, $3)',
        [productId, index + 1, name],
      )
    }
    for (const allergen of p.allergens) {
      await manager.query(
        'INSERT INTO product_allergen (product_id, allergen_id) VALUES ($1, $2)',
        [productId, allergenIds.get(allergen)],
      )
    }
  }
  return inserted
}

async function upsertAllergens(manager: EntityManager): Promise<Map<string, number>> {
  const names = [...new Set(demoProducts.flatMap((p) => p.allergens))]
  await manager.query(
    'INSERT INTO allergen (name) SELECT unnest($1::varchar[]) ON CONFLICT (name) DO NOTHING',
    [names],
  )
  const rows: Array<{ id: number; name: string }> = await manager.query(
    'SELECT id, name FROM allergen WHERE name = ANY($1::varchar[])',
    [names],
  )
  return new Map(rows.map((row) => [row.name, row.id]))
}

export async function seedCouriers(
  manager: EntityManager,
  cityIds: Map<string, string>,
): Promise<number> {
  for (const company of demoCourierCompanies) {
    await manager.query(
      'INSERT INTO courier_company (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [demoId(company.key), company.name],
    )
  }
  let inserted = 0
  for (const c of demoCouriers) {
    inserted += await insert(
      manager,
      `INSERT INTO courier (id, user_id, company_id, city_id, phone, available,
         service_commission_pct)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(c.key),
        demoId(c.userKey),
        c.companyKey ? demoId(c.companyKey) : null,
        cityOf(cityIds, c.city),
        c.phone,
        c.available,
        DEFAULT_COURIER_COMMISSION_PCT,
      ],
    )
  }
  return inserted
}
