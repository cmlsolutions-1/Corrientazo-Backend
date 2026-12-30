import type { MigrationInterface, QueryRunner } from 'typeorm'

const EVENT_TYPES = [
  'CREATED',
  'STATUS_CHANGED',
  'COURIER_ASSIGNED',
  'COURIER_UNASSIGNED',
  'ASSIGNMENT_ACCEPTED',
  'NAVIGATION_STARTED',
  'PICKUP_VERIFIED',
  'DELIVERY_VERIFIED',
  'DELIVERY_FAILED',
  'DELIVERY_FAILURE_RESOLVED',
  'DELIVERY_REVIEWED',
  'PAYMENT_STATUS_CHANGED',
  'PAYOUT_AUTHORIZED',
  'PAYOUT_PAID',
]

const typeCheck = (types: readonly string[]) =>
  `ALTER TABLE order_event ADD CONSTRAINT ck_order_event_type
   CHECK (event_type IN (${types.map((type) => `'${type}'`).join(', ')}))`

/**
 * Escrita a mano: lo que TypeORM no genera para D-5 (schema.sql §7, §8 y §13).
 * - `trg_delivery_assignment_rejection_immutable`: la constancia del rechazo es de solo inserción
 *   (`fn_forbid_mutation`, de OrderingTriggers).
 * - `ix_delivery_assignment_rejection_courier` con `rejected_at DESC` (TypeORM solo lo declara ASC).
 * - `ck_order_event_type` con ASSIGNMENT_REJECTED: TypeORM no detecta el cambio de la expresión de
 *   un CHECK, así que se reemplaza aquí (la entidad ya lo declara).
 */
export class AssignmentRejectionTriggers1798645500000 implements MigrationInterface {
  name = 'AssignmentRejectionTriggers1798645500000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TRIGGER trg_delivery_assignment_rejection_immutable
       BEFORE UPDATE OR DELETE ON delivery_assignment_rejection
       FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`,
    )
    await queryRunner.query('DROP INDEX ix_delivery_assignment_rejection_courier')
    await queryRunner.query(
      `CREATE INDEX ix_delivery_assignment_rejection_courier
       ON delivery_assignment_rejection (courier_id, rejected_at DESC)`,
    )
    await queryRunner.query('ALTER TABLE order_event DROP CONSTRAINT ck_order_event_type')
    await queryRunner.query(
      typeCheck([...EVENT_TYPES.slice(0, 5), 'ASSIGNMENT_REJECTED', ...EVENT_TYPES.slice(5)]),
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // order_event es de solo inserción: el down falla si ya hay eventos ASSIGNMENT_REJECTED.
    await queryRunner.query('ALTER TABLE order_event DROP CONSTRAINT ck_order_event_type')
    await queryRunner.query(typeCheck(EVENT_TYPES))
    await queryRunner.query('DROP INDEX ix_delivery_assignment_rejection_courier')
    await queryRunner.query(
      `CREATE INDEX ix_delivery_assignment_rejection_courier
       ON delivery_assignment_rejection (courier_id, rejected_at)`,
    )
    await queryRunner.query(
      'DROP TRIGGER trg_delivery_assignment_rejection_immutable ON delivery_assignment_rejection',
    )
  }
}
