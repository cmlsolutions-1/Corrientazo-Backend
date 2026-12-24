import type { EntityManager } from 'typeorm'
import {
  DEFAULT_COURIER_COMMISSION_PCT,
  demoCourierCompanies,
  demoCouriers,
  demoProducts,
} from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'
import { cityOf } from './seed-restaurants.js'

/**
 * Seeds de fases futuras (catálogo y domiciliarios). **No se ejecutan**:
 * sus tablas todavía no existen. Cada fase que cree esas entidades los incorpora a
 * `seedDemoData()` (y ajusta el SQL a sus columnas reales). Ver demo-data.ts.
 */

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
