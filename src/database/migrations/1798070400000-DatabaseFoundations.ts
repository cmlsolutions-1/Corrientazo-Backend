import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Escrita a mano: TypeORM no genera extensiones ni funciones.
 * - `citext`: `app_user.email` es citext (correo sin distinguir mayúsculas). Debe existir antes de
 *   la migración que crea `app_user`.
 * - `fn_set_updated_at()`: mantiene `updated_at` en cada UPDATE (schema.sql §Funciones
 *   utilitarias). Cada tabla con `updated_at` asocia su trigger en una migración de su fase.
 */
export class DatabaseFoundations1798070400000 implements MigrationInterface {
  name = 'DatabaseFoundations1798070400000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS citext')
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        NEW.updated_at := now();
        RETURN NEW;
      END $$`)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP FUNCTION IF EXISTS fn_set_updated_at()')
    await queryRunner.query('DROP EXTENSION IF EXISTS citext')
  }
}
