import { argon2id, hash } from 'argon2'
import type { DataSource, EntityManager } from 'typeorm'
import { DEMO_PASSWORD, demoUsers } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount } from './insert-returning-count.js'
import { seedCustomMenuOptions, seedProducts, seedPromotions } from './seed-catalog.js'
import { seedAddresses, seedCarts } from './seed-customer-account.js'
import { seedPayoutAccounts } from './seed-finance.js'
import { seedCourierCompanies, seedCouriers } from './seed-logistics.js'
import { loadCityIds, seedRestaurants, seedServices } from './seed-restaurants.js'

export type PasswordHasher = (plain: string) => Promise<string>

/** argon2id con los parámetros por defecto de `argon2` (m = 64 MiB, t = 3, p = 4). */
export const argon2Hasher: PasswordHasher = (plain) => hash(plain, { type: argon2id })

/** Filas nuevas por tabla. Crece fase a fase, a medida que existen las tablas. */
export interface SeedSummary {
  users: number
  restaurants: number
  services: number
  schedules: number
  products: number
  promotions: number
  customMenuOptions: number
  addresses: number
  carts: number
  courierCompanies: number
  couriers: number
  payoutAccounts: number
}

/**
 * Siembra los datos de demostración. Es idempotente: cada fila tiene un id determinista y se
 * inserta con `ON CONFLICT DO NOTHING`, así que repetirlo no duplica ni sobrescribe datos que se
 * hayan cambiado a mano. Todo ocurre en una transacción. Devuelve cuántas filas nuevas insertó.
 */
export async function seedDemoData(
  dataSource: DataSource,
  hashPassword: PasswordHasher = argon2Hasher,
): Promise<SeedSummary> {
  return dataSource.transaction(async (manager) => {
    // Fase 1 (identidad).
    const users = await seedUsers(manager, hashPassword)
    // Fase 2 (restaurantes; las ciudades son datos de referencia de las migraciones).
    const cityIds = await loadCityIds(manager)
    const restaurants = await seedRestaurants(manager, cityIds)
    const { services, schedules } = await seedServices(manager)
    // Fase 3 (catálogo).
    const products = await seedProducts(manager)
    const promotions = await seedPromotions(manager)
    const customMenuOptions = await seedCustomMenuOptions(manager)
    // Fase 4 (cuenta del cliente).
    const addresses = await seedAddresses(manager, cityIds)
    const carts = await seedCarts(manager)
    // Fase 6 (logística). Los pedidos de demostración (Fase 7) los siembra `seedDemoOrders`, solo
    // desde `npm run seed`: las pruebas necesitan una base sin pedidos.
    const courierCompanies = await seedCourierCompanies(manager)
    const couriers = await seedCouriers(manager, cityIds)
    // Fase 8 (liquidaciones).
    const payoutAccounts = await seedPayoutAccounts(manager)
    return {
      users,
      restaurants,
      services,
      schedules,
      products,
      promotions,
      customMenuOptions,
      addresses,
      carts,
      courierCompanies,
      couriers,
      payoutAccounts,
    }
  })
}

async function seedUsers(manager: EntityManager, hashPassword: PasswordHasher): Promise<number> {
  const existing: Array<{ email: string }> = await manager.query(
    'SELECT email::text AS email FROM app_user WHERE email = ANY($1::citext[])',
    [demoUsers.map((user) => user.email)],
  )
  const existingEmails = new Set(existing.map((row) => row.email.toLowerCase()))
  let inserted = 0
  for (const user of demoUsers) {
    if (existingEmails.has(user.email.toLowerCase())) {
      // Bases sembradas antes del bloque B: el cliente de demostración recibe su teléfono una vez.
      if (user.phone) {
        await manager.query('UPDATE app_user SET phone = $2 WHERE email = $1 AND phone IS NULL', [
          user.email,
          user.phone,
        ])
      }
      continue
    }
    inserted += await insertReturningCount(
      manager,
      `INSERT INTO app_user (id, email, password_hash, full_name, role, phone)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(user.key),
        user.email,
        await hashPassword(DEMO_PASSWORD),
        user.fullName,
        user.role,
        user.phone ?? null,
      ],
    )
  }
  return inserted
}
