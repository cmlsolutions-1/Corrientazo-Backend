import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Escrita a mano: lo que TypeORM no genera para el bloque B (schema.sql §13).
 * - Solo inserción (`fn_forbid_mutation`): `order_chat_message` y `delivery_call_attempt`.
 * - `updated_at` de `order_chat_read` (`fn_set_updated_at`).
 */
export class ContactDuringDeliveryTriggers1798654000000 implements MigrationInterface {
  name = 'ContactDuringDeliveryTriggers1798654000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['order_chat_message', 'delivery_call_attempt']) {
      await queryRunner.query(
        `CREATE TRIGGER trg_${table}_immutable BEFORE UPDATE OR DELETE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`,
      )
    }
    await queryRunner.query(
      `CREATE TRIGGER trg_order_chat_read_updated_at BEFORE UPDATE ON order_chat_read
       FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER trg_order_chat_read_updated_at ON order_chat_read')
    for (const table of ['delivery_call_attempt', 'order_chat_message']) {
      await queryRunner.query(`DROP TRIGGER trg_${table}_immutable ON ${table}`)
    }
  }
}
