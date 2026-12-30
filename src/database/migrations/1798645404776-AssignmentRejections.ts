import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde la entidad de D-5 (decidido el 2026-12-30) y
 * revisada contra docs/database/schema.sql §8: `delivery_assignment_rejection`. Coincide con
 * schema.sql. El trigger de solo inserción, `ix_delivery_assignment_rejection_courier` con
 * `rejected_at DESC` y el tipo de evento ASSIGNMENT_REJECTED van en AssignmentRejectionTriggers.
 */
export class AssignmentRejections1798645404776 implements MigrationInterface {
  name = 'AssignmentRejections1798645404776'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "delivery_assignment_rejection" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "courier_id" uuid NOT NULL, "reason" character varying(300) NOT NULL, "rejected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_delivery_assignment_rejection_reason" CHECK (char_length(btrim(reason)) >= 3), CONSTRAINT "delivery_assignment_rejection_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_delivery_assignment_rejection_courier" ON "delivery_assignment_rejection"  ("courier_id", "rejected_at") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_delivery_assignment_rejection_order" ON "delivery_assignment_rejection"  ("order_id", "rejected_at") `,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_assignment_rejection" ADD CONSTRAINT "delivery_assignment_rejection_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "delivery"("order_id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_assignment_rejection" ADD CONSTRAINT "delivery_assignment_rejection_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "courier"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "delivery_assignment_rejection" DROP CONSTRAINT "delivery_assignment_rejection_courier_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_assignment_rejection" DROP CONSTRAINT "delivery_assignment_rejection_order_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."ix_delivery_assignment_rejection_order"`)
    await queryRunner.query(`DROP INDEX "public"."ix_delivery_assignment_rejection_courier"`)
    await queryRunner.query(`DROP TABLE "delivery_assignment_rejection"`)
  }
}
