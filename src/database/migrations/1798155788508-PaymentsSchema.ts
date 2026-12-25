import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades de la Fase 7 (pagos) y revisada
 * contra docs/database/schema.sql §9: order_payment y payment_transaction. Coincide con schema.sql
 * salvo `payment_transaction.saved_payment_method_id`, que queda fuera hasta resolver D-11 (la
 * tabla `saved_payment_method` no existe), igual que en `checkout`. Los triggers de updated_at
 * van en PaymentsTriggers.
 */
export class PaymentsSchema1798155788508 implements MigrationInterface {
  name = 'PaymentsSchema1798155788508'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "order_payment" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "concept" character varying(10) NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'PENDING', "status_changed_at" TIMESTAMP WITH TIME ZONE, "status_changed_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_order_payment" UNIQUE ("order_id", "concept"), CONSTRAINT "ck_order_payment_status" CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REFUNDED')), CONSTRAINT "ck_order_payment_concept" CHECK (concept IN ('FOOD', 'DELIVERY')), CONSTRAINT "order_payment_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_payment_pending" ON "order_payment"  ("created_at") WHERE status = 'PENDING'`,
    )
    await queryRunner.query(
      `CREATE TABLE "payment_transaction" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "checkout_id" uuid NOT NULL, "order_id" uuid, "transaction_type" character varying(10) NOT NULL, "gateway" character varying(30) NOT NULL, "gateway_reference" character varying(120), "idempotency_key" uuid NOT NULL, "amount" numeric(12,0) NOT NULL, "currency" character(3) NOT NULL DEFAULT 'COP', "status" character varying(10) NOT NULL DEFAULT 'PENDING', "status_detail" character varying(300), "gateway_payload" jsonb, "confirmed_by_user_id" uuid, "confirmed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_payment_transaction_idempotency" UNIQUE ("idempotency_key"), CONSTRAINT "ck_payment_transaction_confirmed" CHECK (confirmed_by_user_id IS NULL OR confirmed_at IS NOT NULL), CONSTRAINT "ck_payment_transaction_currency" CHECK (currency ~ '^[A-Z]{3}$'), CONSTRAINT "ck_payment_transaction_amount" CHECK (amount > 0), CONSTRAINT "ck_payment_transaction_status" CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'VOIDED', 'ERROR')), CONSTRAINT "ck_payment_transaction_type" CHECK (transaction_type IN ('CHARGE', 'REFUND')), CONSTRAINT "payment_transaction_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_payment_transaction_pending" ON "payment_transaction"  ("created_at") WHERE status = 'PENDING'`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_payment_transaction_order" ON "payment_transaction"  ("order_id") WHERE order_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_payment_transaction_checkout" ON "payment_transaction"  ("checkout_id") `,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_payment_transaction_gateway_ref" ON "payment_transaction"  ("gateway", "gateway_reference") WHERE gateway_reference IS NOT NULL`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_status_changed_by_user_id_fkey" FOREIGN KEY ("status_changed_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" ADD CONSTRAINT "payment_transaction_checkout_id_fkey" FOREIGN KEY ("checkout_id") REFERENCES "checkout"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" ADD CONSTRAINT "payment_transaction_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" ADD CONSTRAINT "payment_transaction_confirmed_by_user_id_fkey" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" DROP CONSTRAINT "payment_transaction_confirmed_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" DROP CONSTRAINT "payment_transaction_order_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "payment_transaction" DROP CONSTRAINT "payment_transaction_checkout_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_status_changed_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_order_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."uq_payment_transaction_gateway_ref"`)
    await queryRunner.query(`DROP INDEX "public"."ix_payment_transaction_checkout"`)
    await queryRunner.query(`DROP INDEX "public"."ix_payment_transaction_order"`)
    await queryRunner.query(`DROP INDEX "public"."ix_payment_transaction_pending"`)
    await queryRunner.query(`DROP TABLE "payment_transaction"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_payment_pending"`)
    await queryRunner.query(`DROP TABLE "order_payment"`)
  }
}
