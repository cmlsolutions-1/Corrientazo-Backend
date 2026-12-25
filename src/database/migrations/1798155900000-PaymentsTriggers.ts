import type { MigrationInterface, QueryRunner } from 'typeorm'

const UPDATED_AT_TABLES = ['order_payment', 'payment_transaction'] as const

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de la Fase 7 (schema.sql §13): los
 * triggers `trg_<tabla>_updated_at`. Ninguna de las dos es de solo inserción (cambian de estado).
 */
export class PaymentsTriggers1798155900000 implements MigrationInterface {
  name = 'PaymentsTriggers1798155900000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of UPDATED_AT_TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
      )
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of UPDATED_AT_TABLES) {
      await queryRunner.query(`DROP TRIGGER trg_${table}_updated_at ON ${table}`)
    }
  }
}
