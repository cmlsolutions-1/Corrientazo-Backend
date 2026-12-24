import type { EntityManager } from 'typeorm'
import { demoAddresses, demoUsers } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'
import { cityOf } from './seed-restaurants.js'

/** Seeds de la Fase 4: direcciones de los clientes demo y su carrito (vacío, como createSeed()). */

export async function seedAddresses(
  manager: EntityManager,
  cityIds: Map<string, string>,
): Promise<number> {
  let inserted = 0
  for (const address of demoAddresses) {
    // ON CONFLICT sin destino también cubre uq_customer_address_default: si el cliente ya eligió
    // otra principal, no se le impone la sembrada.
    inserted += await insert(
      manager,
      `INSERT INTO customer_address (id, user_id, city_id, label, sector, address_line, reference,
         latitude, longitude, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(address.key),
        demoId(address.userKey),
        cityOf(cityIds, address.city),
        address.label,
        address.sector,
        address.addressLine,
        address.reference,
        address.latitude,
        address.longitude,
        address.isDefault,
      ],
    )
  }
  return inserted
}

/** Un carrito vacío por cliente demo (el servidor también lo crea al primer uso). */
export async function seedCarts(manager: EntityManager): Promise<number> {
  const customers = demoUsers.filter((user) => user.role === 'CUSTOMER')
  return insert(
    manager,
    `INSERT INTO cart (user_id) SELECT unnest($1::uuid[])
     ON CONFLICT (user_id) DO NOTHING RETURNING id`,
    [customers.map((user) => demoId(user.key))],
  )
}
