import type { EntityManager } from 'typeorm'
import {
  DEFAULT_RESTAURANT_COMMISSION_PCT,
  demoCities,
  demoRestaurants,
  demoServiceSchedules,
} from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'

/** Seeds de la Fase 2: ciudades, restaurantes, servicios y franjas. */

export async function seedCities(manager: EntityManager): Promise<number> {
  let inserted = 0
  for (const city of demoCities) {
    inserted += await insert(
      manager,
      `INSERT INTO city (id, name, department) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING id`,
      [demoId(city.key), city.name, city.department],
    )
  }
  return inserted
}

/** Id de cada ciudad por nombre (las ciudades de demostración tienen nombres únicos). */
export async function loadCityIds(manager: EntityManager): Promise<Map<string, string>> {
  const rows: Array<{ id: string; name: string }> = await manager.query('SELECT id, name FROM city')
  return new Map(rows.map((row) => [row.name, row.id]))
}

export const cityOf = (cityIds: Map<string, string>, name: string): string => {
  const id = cityIds.get(name)
  if (!id) throw new Error(`La ciudad "${name}" no existe: ¿se sembraron las ciudades?`)
  return id
}

/**
 * La comisión sale de `DEFAULT_RESTAURANT_COMMISSION_PCT` (15 %, la regla global de schema.sql
 * §14): `commission_rule` es de la Fase 8 y todavía no existe (ADR-14).
 */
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

/**
 * Las franjas solo se siembran junto con su servicio: si el servicio ya existía, se respeta lo
 * que el restaurante haya configurado (por ejemplo, un día que quitó no vuelve a aparecer).
 */
export async function seedServices(
  manager: EntityManager,
): Promise<{ services: number; schedules: number }> {
  let services = 0
  let schedules = 0
  for (const r of demoRestaurants) {
    for (const schedule of demoServiceSchedules) {
      const serviceId = demoId(`${r.key}-${schedule.mealService}`)
      const created = await insert(
        manager,
        `INSERT INTO restaurant_service (id, restaurant_id, meal_service)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
        [serviceId, demoId(r.key), schedule.mealService],
      )
      services += created
      if (!created) continue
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
