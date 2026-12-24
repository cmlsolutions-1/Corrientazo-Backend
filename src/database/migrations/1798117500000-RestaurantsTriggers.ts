import type { MigrationInterface, QueryRunner } from 'typeorm'

const TABLES = ['city', 'restaurant', 'restaurant_service', 'service_schedule'] as const

/**
 * Escrita a mano: TypeORM no genera triggers. `updated_at` de las tablas de la Fase 2 lo mantiene
 * `fn_set_updated_at()` (DatabaseFoundations), con los mismos nombres que crea el bucle de
 * schema.sql §13 (`trg_<tabla>_updated_at`).
 */
export class RestaurantsTriggers1798117500000 implements MigrationInterface {
  name = 'RestaurantsTriggers1798117500000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
      )
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...TABLES].reverse()) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS trg_${table}_updated_at ON ${table}`)
    }
  }
}
