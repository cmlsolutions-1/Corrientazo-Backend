import type { MigrationInterface, QueryRunner } from 'typeorm'

const TABLES = ['customer_address', 'cart', 'cart_item', 'delivery_fee_tier'] as const

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de la Fase 4.
 * - Triggers `trg_<tabla>_updated_at` (bucle de schema.sql §13).
 * - `uq_delivery_fee_tier` como UNIQUE NULLS NOT DISTINCT (schema.sql §6): sin esto, dos tramos
 *   globales (city_id NULL) con el mismo max_km no chocarían.
 */
export class CustomerAccountTriggers1798141100000 implements MigrationInterface {
  name = 'CustomerAccountTriggers1798141100000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
      )
    }
    await queryRunner.query('ALTER TABLE delivery_fee_tier DROP CONSTRAINT uq_delivery_fee_tier')
    await queryRunner.query(
      `ALTER TABLE delivery_fee_tier
         ADD CONSTRAINT uq_delivery_fee_tier UNIQUE NULLS NOT DISTINCT (city_id, max_km)`,
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE delivery_fee_tier DROP CONSTRAINT uq_delivery_fee_tier')
    await queryRunner.query(
      'ALTER TABLE delivery_fee_tier ADD CONSTRAINT uq_delivery_fee_tier UNIQUE (city_id, max_km)',
    )
    for (const table of [...TABLES].reverse()) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS trg_${table}_updated_at ON ${table}`)
    }
  }
}
