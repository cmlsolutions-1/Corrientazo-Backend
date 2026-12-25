import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades de la Fase 8 (liquidaciones) y
 * revisada contra docs/database/schema.sql §9: payout_account y provider_payout. Coincide con
 * schema.sql. El índice único `lower(wompi_reference)` y los triggers de updated_at van en
 * FinanceTriggers.
 */
export class FinanceSchema1798158272518 implements MigrationInterface {
  name = 'FinanceSchema1798158272518'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "payout_account" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_id" uuid, "courier_id" uuid, "beneficiary_label" character varying(120) NOT NULL, "destination_masked" character varying(60) NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_payout_account_masked" CHECK (destination_masked ~ '[•*]'), CONSTRAINT "ck_payout_account_label" CHECK (char_length(btrim(beneficiary_label)) > 0), CONSTRAINT "ck_payout_account_owner" CHECK (num_nonnulls(restaurant_id, courier_id) = 1), CONSTRAINT "payout_account_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_payout_account_courier" ON "payout_account"  ("courier_id") WHERE courier_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_payout_account_restaurant" ON "payout_account"  ("restaurant_id") WHERE restaurant_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_payout_account_active_courier" ON "payout_account"  ("courier_id") WHERE active AND courier_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_payout_account_active_restaurant" ON "payout_account"  ("restaurant_id") WHERE active AND restaurant_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE TABLE "provider_payout" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "beneficiary_type" character varying(10) NOT NULL, "payout_account_id" uuid NOT NULL, "beneficiary_label" character varying(120) NOT NULL, "destination_masked" character varying(60) NOT NULL, "amount" numeric(12,0) NOT NULL, "commission_pct" numeric(5,2) NOT NULL, "commission_amount" numeric(12,0) NOT NULL, "authorized_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "authorized_by_user_id" uuid NOT NULL, "wompi_reference" character varying(120), "paid_at" TIMESTAMP WITH TIME ZONE, "paid_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_provider_payout_order" UNIQUE ("order_id", "beneficiary_type"), CONSTRAINT "ck_provider_payout_dates" CHECK (paid_at IS NULL OR paid_at >= authorized_at), CONSTRAINT "ck_provider_payout_paid" CHECK ((paid_at IS NULL) = (wompi_reference IS NULL) AND (paid_at IS NULL) = (paid_by_user_id IS NULL)), CONSTRAINT "ck_provider_payout_pct" CHECK (commission_pct BETWEEN 0 AND 100), CONSTRAINT "ck_provider_payout_amount" CHECK (amount > 0 AND commission_amount >= 0), CONSTRAINT "ck_provider_payout_type" CHECK (beneficiary_type IN ('RESTAURANT', 'COURIER')), CONSTRAINT "provider_payout_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_provider_payout_pending" ON "provider_payout"  ("authorized_at") WHERE paid_at IS NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_provider_payout_account" ON "provider_payout"  ("payout_account_id") `,
    )
    await queryRunner.query(
      `ALTER TABLE "payout_account" ADD CONSTRAINT "payout_account_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "payout_account" ADD CONSTRAINT "payout_account_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "courier"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" ADD CONSTRAINT "provider_payout_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" ADD CONSTRAINT "provider_payout_payout_account_id_fkey" FOREIGN KEY ("payout_account_id") REFERENCES "payout_account"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" ADD CONSTRAINT "provider_payout_authorized_by_user_id_fkey" FOREIGN KEY ("authorized_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" ADD CONSTRAINT "provider_payout_paid_by_user_id_fkey" FOREIGN KEY ("paid_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "provider_payout" DROP CONSTRAINT "provider_payout_paid_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" DROP CONSTRAINT "provider_payout_authorized_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" DROP CONSTRAINT "provider_payout_payout_account_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "provider_payout" DROP CONSTRAINT "provider_payout_order_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "payout_account" DROP CONSTRAINT "payout_account_courier_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "payout_account" DROP CONSTRAINT "payout_account_restaurant_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."ix_provider_payout_account"`)
    await queryRunner.query(`DROP INDEX "public"."ix_provider_payout_pending"`)
    await queryRunner.query(`DROP TABLE "provider_payout"`)
    await queryRunner.query(`DROP INDEX "public"."uq_payout_account_active_restaurant"`)
    await queryRunner.query(`DROP INDEX "public"."uq_payout_account_active_courier"`)
    await queryRunner.query(`DROP INDEX "public"."ix_payout_account_restaurant"`)
    await queryRunner.query(`DROP INDEX "public"."ix_payout_account_courier"`)
    await queryRunner.query(`DROP TABLE "payout_account"`)
  }
}
