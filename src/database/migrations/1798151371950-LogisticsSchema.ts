import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades de la Fase 6 (logística) y revisada
 * contra docs/database/schema.sql §8: courier_company, courier, courier_incident y delivery.
 * Coincide con schema.sql salvo lo que TypeORM no genera, que va en LogisticsTriggers: los
 * triggers de disponibilidad, de novedad y de updated_at, y `ix_courier_incident_courier` con
 * `reported_at DESC`.
 */
export class LogisticsSchema1798151371950 implements MigrationInterface {
  name = 'LogisticsSchema1798151371950'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "courier_company" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" character varying(120) NOT NULL, "tax_id" character varying(20), "phone" character varying(20), "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_courier_company_name" UNIQUE ("name"), CONSTRAINT "courier_company_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_courier_company_tax_id" ON "courier_company"  ("tax_id") WHERE tax_id IS NOT NULL`,
    )
    await queryRunner.query(`CREATE TABLE "courier" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "user_role" character varying(20) NOT NULL DEFAULT 'COURIER', "company_id" uuid, "city_id" uuid NOT NULL, "phone" character varying(20) NOT NULL, "vehicle_type" character varying(15), "vehicle_plate" character varying(10), "available" boolean NOT NULL DEFAULT false, "service_commission_pct" numeric(5,2) NOT NULL, "current_latitude" numeric(9,6), "current_longitude" numeric(9,6), "location_accuracy_m" numeric(7,1), "location_updated_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_courier_user" UNIQUE ("user_id"), CONSTRAINT "ck_courier_location" CHECK ((current_latitude IS NULL) = (current_longitude IS NULL)), CONSTRAINT "ck_courier_vehicle" CHECK (vehicle_type IS NULL OR vehicle_type IN ('MOTORCYCLE', 'BICYCLE', 'CAR')), CONSTRAINT "ck_courier_user_role" CHECK (user_role = 'COURIER'), CONSTRAINT "ck_courier_location_fields" CHECK ((current_latitude IS NULL) = (location_updated_at IS NULL)
    AND (location_accuracy_m IS NULL OR (current_latitude IS NOT NULL AND location_accuracy_m >= 0))), CONSTRAINT "ck_courier_commission" CHECK (service_commission_pct BETWEEN 0 AND 100), CONSTRAINT "courier_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_courier_company" ON "courier"  ("company_id") WHERE company_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_courier_dispatch" ON "courier"  ("city_id") WHERE available`,
    )
    await queryRunner.query(`CREATE TABLE "courier_incident" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "courier_id" uuid NOT NULL, "incident_type" character varying(20) NOT NULL, "note" character varying(1000) NOT NULL, "reported_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "resolved_at" TIMESTAMP WITH TIME ZONE, "resolved_by_user_id" uuid, CONSTRAINT "ck_courier_incident_dates" CHECK (resolved_at IS NULL OR resolved_at >= reported_at), CONSTRAINT "ck_courier_incident_resolved" CHECK ((resolved_at IS NULL) = (resolved_by_user_id IS NULL)), CONSTRAINT "ck_courier_incident_note" CHECK (char_length(btrim(note)) >= 5), CONSTRAINT "ck_courier_incident_type" CHECK (incident_type IN (
    'VEHICLE_BREAKDOWN', 'ACCIDENT', 'HEALTH', 'PERSONAL_EMERGENCY', 'APP_PROBLEM', 'OTHER')), CONSTRAINT "courier_incident_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_courier_incident_courier" ON "courier_incident"  ("courier_id", "reported_at") `,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_courier_incident_open" ON "courier_incident"  ("courier_id") WHERE resolved_at IS NULL`,
    )
    await queryRunner.query(`CREATE TABLE "delivery" ("order_id" uuid NOT NULL, "courier_id" uuid, "assignment_status" character varying(12) NOT NULL DEFAULT 'UNASSIGNED', "assigned_at" TIMESTAMP WITH TIME ZONE, "accepted_at" TIMESTAMP WITH TIME ZONE, "pickup_qr_token" character(40), "delivery_qr_token" character(40), "picked_up_at" TIMESTAMP WITH TIME ZONE, "delivered_at" TIMESTAMP WITH TIME ZONE, "reviewed_at" TIMESTAMP WITH TIME ZONE, "reviewed_by_user_id" uuid, "city_id" uuid NOT NULL, "address_label" character varying(60) NOT NULL, "address_line" character varying(200) NOT NULL, "sector" character varying(120) NOT NULL, "reference" character varying(300) NOT NULL DEFAULT '', "latitude" numeric(9,6), "longitude" numeric(9,6), "distance_km" numeric(6,2) NOT NULL, "failure_reason" character varying(20), "failed_at" TIMESTAMP WITH TIME ZONE, "failure_resolution_note" character varying(1000), "failure_resolved_at" TIMESTAMP WITH TIME ZONE, "failure_resolved_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_delivery_failure_resolver" CHECK ((failure_resolved_at IS NULL) = (failure_resolved_by_user_id IS NULL)), CONSTRAINT "ck_delivery_failure_resolved" CHECK (failure_resolved_at IS NULL OR failed_at IS NOT NULL), CONSTRAINT "ck_delivery_failure" CHECK ((failure_reason IS NULL) = (failed_at IS NULL)), CONSTRAINT "ck_delivery_failure_reason" CHECK (failure_reason IS NULL OR failure_reason IN (
    'NO_RESPONSE', 'REFUSED', 'WRONG_ADDRESS', 'UNREACHABLE')), CONSTRAINT "ck_delivery_distance" CHECK (distance_km >= 0), CONSTRAINT "ck_delivery_coords" CHECK ((latitude IS NULL) = (longitude IS NULL)), CONSTRAINT "ck_delivery_reviewer" CHECK ((reviewed_at IS NULL) = (reviewed_by_user_id IS NULL)), CONSTRAINT "ck_delivery_reviewed" CHECK (reviewed_at IS NULL OR delivered_at IS NOT NULL), CONSTRAINT "ck_delivery_delivered" CHECK (delivered_at IS NULL OR picked_up_at IS NOT NULL), CONSTRAINT "ck_delivery_pickup" CHECK (picked_up_at IS NULL
    OR (assignment_status = 'ACCEPTED' AND pickup_qr_token IS NOT NULL
        AND delivery_qr_token IS NOT NULL)), CONSTRAINT "ck_delivery_qr_format" CHECK (pickup_qr_token ~ '^[0-9a-f]{40}$'
    AND delivery_qr_token ~ '^[0-9a-f]{40}$'), CONSTRAINT "ck_delivery_accepted" CHECK (assignment_status <> 'ACCEPTED' OR accepted_at IS NOT NULL), CONSTRAINT "ck_delivery_assignment" CHECK ((assignment_status = 'UNASSIGNED') = (courier_id IS NULL)), CONSTRAINT "ck_delivery_assignment_status" CHECK (assignment_status IN ('UNASSIGNED', 'ASSIGNED', 'ACCEPTED')), CONSTRAINT "delivery_pkey" PRIMARY KEY ("order_id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_delivery_open_failures" ON "delivery"  ("failed_at") WHERE failed_at IS NOT NULL AND failure_resolved_at IS NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_delivery_courier" ON "delivery"  ("courier_id", "assignment_status") WHERE courier_id IS NOT NULL`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier" ADD CONSTRAINT "fk_courier_user" FOREIGN KEY ("user_id", "user_role") REFERENCES "app_user"("id","role") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier" ADD CONSTRAINT "courier_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "courier_company"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier" ADD CONSTRAINT "courier_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier_incident" ADD CONSTRAINT "courier_incident_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "courier"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier_incident" ADD CONSTRAINT "courier_incident_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "delivery_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "delivery_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "courier"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "delivery_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "delivery_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "delivery_failure_resolved_by_user_id_fkey" FOREIGN KEY ("failure_resolved_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "delivery" DROP CONSTRAINT "delivery_failure_resolved_by_user_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "delivery" DROP CONSTRAINT "delivery_city_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "delivery" DROP CONSTRAINT "delivery_reviewed_by_user_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "delivery" DROP CONSTRAINT "delivery_courier_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP CONSTRAINT "delivery_order_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "courier_incident" DROP CONSTRAINT "courier_incident_resolved_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "courier_incident" DROP CONSTRAINT "courier_incident_courier_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "courier" DROP CONSTRAINT "courier_city_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "courier" DROP CONSTRAINT "courier_company_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "courier" DROP CONSTRAINT "fk_courier_user"`)
    await queryRunner.query(`DROP INDEX "public"."ix_delivery_courier"`)
    await queryRunner.query(`DROP INDEX "public"."ix_delivery_open_failures"`)
    await queryRunner.query(`DROP TABLE "delivery"`)
    await queryRunner.query(`DROP INDEX "public"."uq_courier_incident_open"`)
    await queryRunner.query(`DROP INDEX "public"."ix_courier_incident_courier"`)
    await queryRunner.query(`DROP TABLE "courier_incident"`)
    await queryRunner.query(`DROP INDEX "public"."ix_courier_dispatch"`)
    await queryRunner.query(`DROP INDEX "public"."ix_courier_company"`)
    await queryRunner.query(`DROP TABLE "courier"`)
    await queryRunner.query(`DROP INDEX "public"."uq_courier_company_tax_id"`)
    await queryRunner.query(`DROP TABLE "courier_company"`)
  }
}
