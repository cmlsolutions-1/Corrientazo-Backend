import type { EntityManager } from 'typeorm'
import { DEFAULT_COURIER_COMMISSION_PCT, demoCourierCompanies, demoCouriers } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'
import { cityOf } from './seed-restaurants.js'

/**
 * Seeds de fases futuras (domiciliarios). **No se ejecutan**:
 * sus tablas todavía no existen. Cada fase que cree esas entidades los incorpora a
 * `seedDemoData()` (y ajusta el SQL a sus columnas reales). Ver demo-data.ts.
 */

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
