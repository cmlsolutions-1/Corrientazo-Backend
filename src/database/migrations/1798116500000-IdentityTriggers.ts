import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Escrita a mano: TypeORM no genera triggers. `updated_at` de `app_user` lo mantiene
 * `fn_set_updated_at()` (DatabaseFoundations), como en schema.sql §13, también para los UPDATE
 * hechos en SQL directo.
 */
export class IdentityTriggers1798116500000 implements MigrationInterface {
  name = 'IdentityTriggers1798116500000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TRIGGER trg_app_user_updated_at BEFORE UPDATE ON app_user
       FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER IF EXISTS trg_app_user_updated_at ON app_user')
  }
}
