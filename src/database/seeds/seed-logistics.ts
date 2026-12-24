import type { EntityManager } from 'typeorm'
import { DEFAULT_COURIER_COMMISSION_PCT, demoCourierCompanies, demoCouriers } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'
import { cityOf } from './seed-restaurants.js'

/**
 * Seeds de la Fase 6: la empresa "Rápidos del Eje" y los cuatro domiciliarios de `createSeed()`.
 * La posición del frontend se guarda como última posición conocida, para que la asignación
 * automática pueda medir la distancia desde el primer pedido; se borra al entregar (ADR-25).
 */
export async function seedCourierCompanies(manager: EntityManager): Promise<number> {
  let inserted = 0
  for (const company of demoCourierCompanies) {
    inserted += await insert(
      manager,
      'INSERT INTO courier_company (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
      [demoId(company.key), company.name],
    )
  }
  return inserted
}

export async function seedCouriers(
  manager: EntityManager,
  cityIds: Map<string, string>,
): Promise<number> {
  let inserted = 0
  for (const courier of demoCouriers) {
    inserted += await insert(
      manager,
      `INSERT INTO courier (id, user_id, company_id, city_id, phone, available,
         service_commission_pct, current_latitude, current_longitude, location_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(courier.key),
        demoId(courier.userKey),
        courier.companyKey ? demoId(courier.companyKey) : null,
        cityOf(cityIds, courier.city),
        courier.phone,
        courier.available,
        DEFAULT_COURIER_COMMISSION_PCT,
        courier.latitude,
        courier.longitude,
      ],
    )
  }
  return inserted
}
