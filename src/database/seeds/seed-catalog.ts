import type { EntityManager } from 'typeorm'
import { demoCustomMenuOptions, demoProducts, demoPromotions } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'

/** Seeds de la Fase 3: productos (con ingredientes y alérgenos), promociones y menú al gusto. */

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

export async function seedPromotions(manager: EntityManager): Promise<number> {
  let inserted = 0
  for (const promotion of demoPromotions) {
    inserted += await insert(
      manager,
      `INSERT INTO promotion (id, restaurant_id, name, description, image_url, meal_service,
         original_price, promo_price, starts_on, ends_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(promotion.key),
        demoId(promotion.restaurantKey),
        promotion.name,
        promotion.description,
        promotion.imageUrl,
        promotion.mealService,
        promotion.originalPrice.toString(),
        promotion.promoPrice.toString(),
        promotion.startsOn,
        promotion.endsOn,
      ],
    )
  }
  return inserted
}

/** Las opciones usan los grupos de referencia (migración ReferenceMenuOptionGroups). */
export async function seedCustomMenuOptions(manager: EntityManager): Promise<number> {
  const groups: Array<{ id: number; meal_service: string; name: string }> = await manager.query(
    'SELECT id, meal_service, name FROM menu_option_group',
  )
  const groupId = (mealService: string, name: string) => {
    const group = groups.find((row) => row.meal_service === mealService && row.name === name)
    if (!group)
      throw new Error(
        `El grupo "${name}" (${mealService}) no existe: ¿se aplicaron las migraciones?`,
      )
    return group.id
  }
  let inserted = 0
  for (const option of demoCustomMenuOptions) {
    inserted += await insert(
      manager,
      `INSERT INTO custom_menu_option (id, restaurant_id, option_group_id, name, description, price)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(option.key),
        demoId(option.restaurantKey),
        groupId(option.mealService, option.group),
        option.name,
        option.description,
        option.price.toString(),
      ],
    )
  }
  return inserted
}
