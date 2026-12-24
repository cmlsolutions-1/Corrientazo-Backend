import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` (Fase 2: territorio, restaurantes y horarios) y
 * revisada contra docs/database/schema.sql §1 y §3: tipos, defaults, PK, UNIQUE, CHECK, índice
 * parcial y FK (incluida la compuesta por rol `fk_restaurant_owner`) coinciden. No se modificó
 * el SQL generado. Única diferencia cosmética: TypeORM escribe los defaults de smallint entre
 * comillas ('30'), que PostgreSQL convierte al mismo valor.
 */
export class RestaurantsSchema1798117394022 implements MigrationInterface {
  name = 'RestaurantsSchema1798117394022'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "city" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" character varying(80) NOT NULL, "department" character varying(80) NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_city_name_department" UNIQUE ("name", "department"), CONSTRAINT "city_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "restaurant" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "owner_user_id" uuid NOT NULL, "owner_role" character varying(20) NOT NULL DEFAULT 'RESTAURANT', "city_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "slug" character varying(140) NOT NULL, "description" character varying(500) NOT NULL DEFAULT '', "public_sector" character varying(120) NOT NULL, "operational_address" character varying(200) NOT NULL, "latitude" numeric(9,6) NOT NULL, "longitude" numeric(9,6) NOT NULL, "image_url" character varying(500), "active" boolean NOT NULL DEFAULT true, "min_notice_minutes" smallint NOT NULL DEFAULT '30', "max_schedule_days" smallint NOT NULL DEFAULT '7', "capacity_per_slot" smallint, "service_commission_pct" numeric(5,2) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_restaurant_slug" UNIQUE ("slug"), CONSTRAINT "uq_restaurant_owner" UNIQUE ("owner_user_id"), CONSTRAINT "ck_restaurant_capacity" CHECK (capacity_per_slot IS NULL OR capacity_per_slot > 0), CONSTRAINT "ck_restaurant_schedule_days" CHECK (max_schedule_days BETWEEN 1 AND 30), CONSTRAINT "ck_restaurant_notice" CHECK (min_notice_minutes >= 0), CONSTRAINT "ck_restaurant_longitude" CHECK (longitude BETWEEN -180 AND 180), CONSTRAINT "ck_restaurant_latitude" CHECK (latitude  BETWEEN -90  AND 90), CONSTRAINT "ck_restaurant_slug" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'), CONSTRAINT "ck_restaurant_owner_role" CHECK (owner_role = 'RESTAURANT'), CONSTRAINT "ck_restaurant_commission" CHECK (service_commission_pct BETWEEN 0 AND 100), CONSTRAINT "restaurant_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_restaurant_city_active" ON "restaurant"  ("city_id") WHERE active`,
    )
    await queryRunner.query(
      `CREATE TABLE "service_schedule" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_service_id" uuid NOT NULL, "weekday" smallint NOT NULL, "opens_at" TIME NOT NULL, "closes_at" TIME NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_service_schedule_day" UNIQUE ("restaurant_service_id", "weekday"), CONSTRAINT "ck_service_schedule_range" CHECK (opens_at < closes_at), CONSTRAINT "ck_service_schedule_weekday" CHECK (weekday BETWEEN 0 AND 6), CONSTRAINT "service_schedule_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "restaurant_service" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_id" uuid NOT NULL, "meal_service" character varying(10) NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_restaurant_service" UNIQUE ("restaurant_id", "meal_service"), CONSTRAINT "ck_restaurant_service_meal" CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "restaurant_service_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `ALTER TABLE "restaurant" ADD CONSTRAINT "fk_restaurant_owner" FOREIGN KEY ("owner_user_id", "owner_role") REFERENCES "app_user"("id","role") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "restaurant" ADD CONSTRAINT "restaurant_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "service_schedule" ADD CONSTRAINT "service_schedule_restaurant_service_id_fkey" FOREIGN KEY ("restaurant_service_id") REFERENCES "restaurant_service"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "restaurant_service" ADD CONSTRAINT "restaurant_service_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "restaurant_service" DROP CONSTRAINT "restaurant_service_restaurant_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "service_schedule" DROP CONSTRAINT "service_schedule_restaurant_service_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "restaurant" DROP CONSTRAINT "restaurant_city_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "restaurant" DROP CONSTRAINT "fk_restaurant_owner"`)
    await queryRunner.query(`DROP TABLE "restaurant_service"`)
    await queryRunner.query(`DROP TABLE "service_schedule"`)
    await queryRunner.query(`DROP INDEX "public"."ix_restaurant_city_active"`)
    await queryRunner.query(`DROP TABLE "restaurant"`)
    await queryRunner.query(`DROP TABLE "city"`)
  }
}
