import type { MigrationInterface, QueryRunner } from 'typeorm'

const UPDATED_AT_TABLES = [
  'platform_payment_method',
  'platform_promotion',
  'customer_order',
] as const
const INSERT_ONLY_TABLES = ['order_event', 'commission_rule'] as const

/** Índices que en schema.sql §7 ordenan `created_at DESC` (TypeORM solo los declara ASC). */
const DESC_INDEXES = [
  { name: 'ix_checkout_user', table: 'checkout', columns: 'user_id, created_at' },
  {
    name: 'ix_customer_order_customer',
    table: 'customer_order',
    columns: 'customer_id, created_at',
  },
  {
    name: 'ix_customer_order_restaurant',
    table: 'customer_order',
    columns: 'restaurant_id, status, created_at',
  },
  { name: 'ix_customer_order_status', table: 'customer_order', columns: 'status, created_at' },
] as const

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de la Fase 5.
 * - `fn_forbid_mutation` (schema.sql §1) y los triggers de solo inserción de `order_event` y
 *   `commission_rule` (§13).
 * - Triggers `trg_<tabla>_updated_at` (bucle de §13).
 * - `uq_commission_rule` como UNIQUE NULLS NOT DISTINCT (§6): una sola regla global por fecha.
 * - Los índices `created_at DESC` de §7. La deriva de TypeORM compara nombre y columnas, no el orden.
 * - La vista `v_current_commission_rule` (§12).
 */
export class OrderingTriggers1798144300000 implements MigrationInterface {
  name = 'OrderingTriggers1798144300000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_forbid_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'La tabla % es de solo inserción', TG_TABLE_NAME
          USING ERRCODE = 'restrict_violation';
      END $$`)
    for (const table of INSERT_ONLY_TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_immutable BEFORE UPDATE OR DELETE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`,
      )
    }
    for (const table of UPDATED_AT_TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_updated_at BEFORE UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
      )
    }
    await queryRunner.query('ALTER TABLE commission_rule DROP CONSTRAINT uq_commission_rule')
    await queryRunner.query(
      `ALTER TABLE commission_rule
         ADD CONSTRAINT uq_commission_rule UNIQUE NULLS NOT DISTINCT (city_id, effective_from)`,
    )
    for (const index of DESC_INDEXES) {
      await queryRunner.query(`DROP INDEX ${index.name}`)
      await queryRunner.query(
        `CREATE INDEX ${index.name} ON ${index.table} (${index.columns} DESC)`,
      )
    }
    await queryRunner.query(`
      CREATE VIEW v_current_commission_rule AS
      SELECT c.id AS city_id,
             cr.food_commission_pct,
             cr.delivery_commission_pct,
             cr.effective_from
      FROM city c
      CROSS JOIN LATERAL (
        SELECT r.food_commission_pct, r.delivery_commission_pct, r.effective_from
        FROM commission_rule r
        WHERE (r.city_id = c.id OR r.city_id IS NULL)
          AND r.effective_from <= now()
        ORDER BY (r.city_id IS NULL), r.effective_from DESC
        LIMIT 1
      ) cr`)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP VIEW IF EXISTS v_current_commission_rule')
    for (const index of [...DESC_INDEXES].reverse()) {
      await queryRunner.query(`DROP INDEX ${index.name}`)
      await queryRunner.query(`CREATE INDEX ${index.name} ON ${index.table} (${index.columns})`)
    }
    await queryRunner.query('ALTER TABLE commission_rule DROP CONSTRAINT uq_commission_rule')
    await queryRunner.query(
      'ALTER TABLE commission_rule ADD CONSTRAINT uq_commission_rule UNIQUE (city_id, effective_from)',
    )
    for (const table of [...UPDATED_AT_TABLES].reverse()) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS trg_${table}_updated_at ON ${table}`)
    }
    for (const table of [...INSERT_ONLY_TABLES].reverse()) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS trg_${table}_immutable ON ${table}`)
    }
    await queryRunner.query('DROP FUNCTION IF EXISTS fn_forbid_mutation()')
  }
}
