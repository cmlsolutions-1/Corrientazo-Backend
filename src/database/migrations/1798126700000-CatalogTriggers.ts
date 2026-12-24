import type { MigrationInterface, QueryRunner } from 'typeorm'

const TABLES = ['product', 'promotion', 'custom_menu_option'] as const

/**
 * Escrita a mano: TypeORM no genera triggers. `updated_at` de las tablas del catálogo lo mantiene
 * `fn_set_updated_at()`, con los nombres del bucle de schema.sql §13 (`trg_<tabla>_updated_at`).
 */
export class CatalogTriggers1798126700000 implements MigrationInterface {
  name = 'CatalogTriggers1798126700000'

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
