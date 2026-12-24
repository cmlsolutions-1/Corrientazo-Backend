import type { MigrationInterface, QueryRunner } from 'typeorm'

const UPDATED_AT_TABLES = ['courier_company', 'courier', 'delivery'] as const

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de la Fase 6 (schema.sql §8 y §13).
 * - `trg_courier_availability_guard`: un domiciliario con novedad abierta no puede quedar
 *   disponible (hallazgo 50; el servicio traduce el `check_violation` a un 409 claro).
 * - `trg_courier_incident_goes_offline`: reportar una novedad lo desconecta.
 * - Triggers `trg_<tabla>_updated_at`.
 * - `ix_courier_incident_courier` con `reported_at DESC` (TypeORM solo lo declara ASC).
 */
export class LogisticsTriggers1798151500000 implements MigrationInterface {
  name = 'LogisticsTriggers1798151500000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_courier_availability_guard() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.available AND EXISTS (
             SELECT 1 FROM courier_incident i
             WHERE i.courier_id = NEW.id AND i.resolved_at IS NULL) THEN
          RAISE EXCEPTION 'El domiciliario % tiene una novedad abierta', NEW.id
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END $$`)
    await queryRunner.query(`
      CREATE TRIGGER trg_courier_availability_guard
        BEFORE INSERT OR UPDATE OF available ON courier
        FOR EACH ROW EXECUTE FUNCTION fn_courier_availability_guard()`)
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_courier_incident_goes_offline() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE courier SET available = false WHERE id = NEW.courier_id AND available;
        RETURN NEW;
      END $$`)
    await queryRunner.query(`
      CREATE TRIGGER trg_courier_incident_goes_offline
        AFTER INSERT ON courier_incident
        FOR EACH ROW EXECUTE FUNCTION fn_courier_incident_goes_offline()`)
    for (const table of UPDATED_AT_TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
      )
    }
    await queryRunner.query('DROP INDEX ix_courier_incident_courier')
    await queryRunner.query(
      'CREATE INDEX ix_courier_incident_courier ON courier_incident (courier_id, reported_at DESC)',
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX ix_courier_incident_courier')
    await queryRunner.query(
      'CREATE INDEX ix_courier_incident_courier ON courier_incident (courier_id, reported_at)',
    )
    for (const table of [...UPDATED_AT_TABLES].reverse()) {
      await queryRunner.query(`DROP TRIGGER trg_${table}_updated_at ON ${table}`)
    }
    await queryRunner.query('DROP TRIGGER trg_courier_incident_goes_offline ON courier_incident')
    await queryRunner.query('DROP FUNCTION fn_courier_incident_goes_offline()')
    await queryRunner.query('DROP TRIGGER trg_courier_availability_guard ON courier')
    await queryRunner.query('DROP FUNCTION fn_courier_availability_guard()')
  }
}
