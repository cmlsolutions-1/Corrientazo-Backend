import type { MigrationInterface, QueryRunner } from 'typeorm'

const UPDATED_AT_TABLES = ['payout_account', 'provider_payout'] as const

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de la Fase 8 (schema.sql §9 y §13): el
 * índice único de expresión `uq_provider_payout_wompi_ref` (una referencia de Wompi no se registra
 * dos veces, sin distinguir mayúsculas, como `recordProviderPayout`) y los triggers
 * `trg_<tabla>_updated_at`. Las vistas de §12 que usa esta fase (`v_current_commission_rule`) ya
 * existen desde OrderingTriggers.
 */
export class FinanceTriggers1798158300000 implements MigrationInterface {
  name = 'FinanceTriggers1798158300000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_provider_payout_wompi_ref ON provider_payout (lower(wompi_reference))
       WHERE wompi_reference IS NOT NULL`,
    )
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
    await queryRunner.query('DROP INDEX uq_provider_payout_wompi_ref')
  }
}
