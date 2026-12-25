import type { EntityManager } from 'typeorm'
import { demoPayoutAccounts } from './demo-data.js'
import { demoId } from './demo-id.js'
import { insertReturningCount as insert } from './insert-returning-count.js'

/**
 * Fase 8: cuentas vinculadas de demostración. `ON CONFLICT DO NOTHING` sin objetivo también salta
 * si el proveedor ya tiene otra cuenta activa (la vinculó el admin): no se sobrescribe.
 */
export async function seedPayoutAccounts(manager: EntityManager): Promise<number> {
  let inserted = 0
  for (const account of demoPayoutAccounts) {
    const restaurant = 'restaurant' in account.owner ? demoId(account.owner.restaurant) : null
    const courier = 'courier' in account.owner ? demoId(account.owner.courier) : null
    inserted += await insert(
      manager,
      `INSERT INTO payout_account (id, restaurant_id, courier_id, beneficiary_label,
         destination_masked)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
      [
        demoId(account.key),
        restaurant,
        courier,
        account.beneficiaryLabel,
        account.destinationMasked,
      ],
    )
  }
  return inserted
}
