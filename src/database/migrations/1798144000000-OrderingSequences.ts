import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Escrita a mano y anterior a la generada de la Fase 5: `customer_order.order_number` tiene como
 * DEFAULT `'COR-' || nextval('order_number_seq')` y la secuencia debe existir antes de crear la
 * tabla. Empieza en 1050, como la numeración del frontend (schema.sql §7).
 */
export class OrderingSequences1798144000000 implements MigrationInterface {
  name = 'OrderingSequences1798144000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SEQUENCE order_number_seq START WITH 1050')
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP SEQUENCE IF EXISTS order_number_seq')
  }
}
