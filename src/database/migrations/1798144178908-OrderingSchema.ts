import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades de la Fase 5 (checkout y pedidos)
 * y revisada contra docs/database/schema.sql §6 y §7. Crea commission_rule, platform_payment_method,
 * platform_promotion, checkout, customer_order, order_item, order_item_option y order_event.
 *
 * Ajustes a mano sobre lo generado:
 * - Las filas de `typeorm_metadata` (expresiones de las columnas generadas, que TypeORM usa para
 *   detectar deriva) usan `current_database()` y `current_schema()` en vez del nombre de la BD
 *   local, para que la migración sirva en cualquier base.
 * - Se crea `typeorm_metadata` si no existe (mismas columnas que crea TypeORM). El CLI la crea solo
 *   cuando carga entidades con columnas generadas; el runner del contenedor no carga entidades.
 *   Es una tabla de infraestructura de TypeORM, como `typeorm_migrations`: el `down` no la borra.
 *
 * Lo que TypeORM no genera va en OrderingTriggers: triggers (updated_at y solo inserción),
 * `uq_commission_rule` NULLS NOT DISTINCT, los índices `created_at DESC` y la vista
 * `v_current_commission_rule`. La secuencia `order_number_seq` la crea OrderingSequences.
 *
 * Sin `checkout.saved_payment_method_id` (D-11) ni las tablas de entrega y pagos (Fases 6 y 7).
 */

export class OrderingSchema1798144178908 implements MigrationInterface {
  name = 'OrderingSchema1798144178908'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "typeorm_metadata" ("type" character varying NOT NULL, "database" character varying, "schema" character varying, "table" character varying, "name" character varying, "value" text)`,
    )
    await queryRunner.query(
      `CREATE TABLE "commission_rule" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "city_id" uuid, "food_commission_pct" numeric(5,2) NOT NULL, "delivery_commission_pct" numeric(5,2) NOT NULL, "effective_from" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_commission_rule" UNIQUE ("city_id", "effective_from"), CONSTRAINT "ck_commission_rule_delivery" CHECK (delivery_commission_pct BETWEEN 0 AND 100), CONSTRAINT "ck_commission_rule_food" CHECK (food_commission_pct     BETWEEN 0 AND 100), CONSTRAINT "commission_rule_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "platform_payment_method" ("code" character varying(20) NOT NULL, "label" character varying(60) NOT NULL, "channel" character varying(20) NOT NULL, "active" boolean NOT NULL DEFAULT true, "sort_order" smallint NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_platform_payment_method_channel" CHECK (channel IN ('CASH', 'GATEWAY', 'MANUAL_TRANSFER')), CONSTRAINT "platform_payment_method_pkey" PRIMARY KEY ("code"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "platform_promotion" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" character varying(80) NOT NULL, "kind" character varying(10) NOT NULL, "percent" numeric(5,2) NOT NULL, "active" boolean NOT NULL DEFAULT true, "starts_on" date NOT NULL, "ends_on" date NOT NULL, "created_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_platform_promotion_dates" CHECK (starts_on <= ends_on), CONSTRAINT "ck_platform_promotion_percent" CHECK (percent > 0 AND percent <= 100), CONSTRAINT "ck_platform_promotion_name" CHECK (char_length(btrim(name)) >= 3), CONSTRAINT "ck_platform_promotion_kind" CHECK (kind IN ('FOOD', 'DELIVERY')), CONSTRAINT "platform_promotion_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_platform_promotion_current" ON "platform_promotion"  ("kind", "starts_on", "ends_on") WHERE active`,
    )
    await queryRunner.query(
      `CREATE TABLE "order_item_option" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_item_id" uuid NOT NULL, "custom_menu_option_id" uuid, "group_name" character varying(40) NOT NULL, "option_name" character varying(120) NOT NULL, "price" numeric(12,0) NOT NULL, CONSTRAINT "ck_order_item_option_price" CHECK (price > 0), CONSTRAINT "order_item_option_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_item_option_option" ON "order_item_option"  ("custom_menu_option_id") WHERE custom_menu_option_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_item_option_item" ON "order_item_option"  ("order_item_id") `,
    )
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      ['order_item', 'GENERATED_COLUMN', 'line_total', 'unit_price * quantity'],
    )
    await queryRunner.query(`CREATE TABLE "order_item" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "item_type" character varying(12) NOT NULL, "product_id" uuid, "promotion_id" uuid, "item_name" character varying(160) NOT NULL, "meal_service" character varying(10) NOT NULL, "unit_price" numeric(12,0) NOT NULL, "quantity" integer NOT NULL, "line_total" numeric(12,0) GENERATED ALWAYS AS (unit_price * quantity) STORED NOT NULL, "note" character varying(300) NOT NULL DEFAULT '', CONSTRAINT "ck_order_item_kind" CHECK ((item_type = 'PRODUCT'     AND product_id IS NOT NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND product_id IS NULL AND promotion_id IS NULL)), CONSTRAINT "ck_order_item_quantity" CHECK (quantity > 0), CONSTRAINT "ck_order_item_price" CHECK (unit_price > 0), CONSTRAINT "ck_order_item_meal" CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "ck_order_item_type" CHECK (item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')), CONSTRAINT "order_item_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_order_item_promotion" ON "order_item"  ("promotion_id") WHERE promotion_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_item_product" ON "order_item"  ("product_id") WHERE product_id IS NOT NULL`,
    )
    await queryRunner.query(`CREATE INDEX "ix_order_item_order" ON "order_item"  ("order_id") `)
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      [
        'customer_order',
        'GENERATED_COLUMN',
        'total_amount',
        'food_subtotal + delivery_fee - food_discount_amount - delivery_discount_amount',
      ],
    )
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      [
        'customer_order',
        'GENERATED_COLUMN',
        'food_commission_amount',
        'round(food_subtotal * food_commission_pct / 100)',
      ],
    )
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      [
        'customer_order',
        'GENERATED_COLUMN',
        'delivery_commission_amount',
        'round(delivery_fee * delivery_commission_pct / 100)',
      ],
    )
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      [
        'customer_order',
        'GENERATED_COLUMN',
        'restaurant_net_amount',
        'food_subtotal - round(food_subtotal * food_commission_pct / 100)',
      ],
    )
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (current_database(), current_schema(), $1, $2, $3, $4)`,
      [
        'customer_order',
        'GENERATED_COLUMN',
        'courier_net_amount',
        'delivery_fee - round(delivery_fee * delivery_commission_pct / 100)',
      ],
    )
    await queryRunner.query(`CREATE TABLE "customer_order" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_number" character varying(20) NOT NULL DEFAULT ('COR-' || nextval('order_number_seq')), "checkout_id" uuid NOT NULL, "customer_id" uuid NOT NULL, "restaurant_id" uuid NOT NULL, "status" character varying(15) NOT NULL DEFAULT 'PENDING', "prep_estimate_minutes" smallint NOT NULL, "food_subtotal" numeric(12,0) NOT NULL, "delivery_fee" numeric(12,0) NOT NULL, "food_commission_pct" numeric(5,2) NOT NULL, "delivery_commission_pct" numeric(5,2) NOT NULL, "food_platform_promotion_id" uuid, "food_discount_amount" numeric(12,0) NOT NULL DEFAULT '0', "delivery_platform_promotion_id" uuid, "delivery_discount_amount" numeric(12,0) NOT NULL DEFAULT '0', "total_amount" numeric(12,0) GENERATED ALWAYS AS (food_subtotal + delivery_fee - food_discount_amount - delivery_discount_amount) STORED NOT NULL, "food_commission_amount" numeric(12,0) GENERATED ALWAYS AS (round(food_subtotal * food_commission_pct / 100)) STORED NOT NULL, "delivery_commission_amount" numeric(12,0) GENERATED ALWAYS AS (round(delivery_fee * delivery_commission_pct / 100)) STORED NOT NULL, "restaurant_net_amount" numeric(12,0) GENERATED ALWAYS AS (food_subtotal - round(food_subtotal * food_commission_pct / 100)) STORED NOT NULL, "courier_net_amount" numeric(12,0) GENERATED ALWAYS AS (delivery_fee - round(delivery_fee * delivery_commission_pct / 100)) STORED NOT NULL, "stock_released_at" TIMESTAMP WITH TIME ZONE, "finances_posted_at" TIMESTAMP WITH TIME ZONE, "version" integer NOT NULL DEFAULT '1', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_customer_order_number" UNIQUE ("order_number"), CONSTRAINT "ck_customer_order_finances" CHECK (finances_posted_at IS NULL OR status = 'DELIVERED'), CONSTRAINT "ck_customer_order_stock_release" CHECK (stock_released_at IS NULL OR status IN ('REJECTED', 'CANCELLED')), CONSTRAINT "ck_customer_order_delivery_pct" CHECK (delivery_commission_pct BETWEEN 0 AND 100), CONSTRAINT "ck_customer_order_food_pct" CHECK (food_commission_pct     BETWEEN 0 AND 100), CONSTRAINT "ck_customer_order_delivery_discount" CHECK (delivery_discount_amount >= 0
    AND delivery_discount_amount <= round(delivery_fee * delivery_commission_pct / 100)
    AND (delivery_platform_promotion_id IS NULL) = (delivery_discount_amount = 0)), CONSTRAINT "ck_customer_order_food_discount" CHECK (food_discount_amount >= 0
    AND food_discount_amount <= round(food_subtotal * food_commission_pct / 100)
    AND (food_platform_promotion_id IS NULL) = (food_discount_amount = 0)), CONSTRAINT "ck_customer_order_amounts" CHECK (food_subtotal >= 0 AND delivery_fee >= 0), CONSTRAINT "ck_customer_order_prep" CHECK (prep_estimate_minutes > 0), CONSTRAINT "ck_customer_order_status" CHECK (status IN (
    'PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY',
    'DELIVERED', 'NOT_RECEIVED', 'REJECTED', 'CANCELLED')), CONSTRAINT "customer_order_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_restaurant_queue" ON "customer_order"  ("restaurant_id", "created_at") WHERE status IN ('PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY')`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_delivery_promo" ON "customer_order"  ("delivery_platform_promotion_id") WHERE delivery_platform_promotion_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_food_promo" ON "customer_order"  ("food_platform_promotion_id") WHERE food_platform_promotion_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_status" ON "customer_order"  ("status", "created_at") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_restaurant" ON "customer_order"  ("restaurant_id", "status", "created_at") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_customer" ON "customer_order"  ("customer_id", "created_at") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_order_checkout" ON "customer_order"  ("checkout_id") `,
    )
    await queryRunner.query(
      `CREATE TABLE "checkout" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "payment_method_code" character varying(20) NOT NULL, "delivery_mode" character varying(10) NOT NULL, "requested_for" TIMESTAMP WITH TIME ZONE, "idempotency_key" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_checkout_idempotency" UNIQUE ("idempotency_key"), CONSTRAINT "uq_checkout_id_user" UNIQUE ("id", "user_id"), CONSTRAINT "ck_checkout_requested_for" CHECK ((delivery_mode = 'SCHEDULED') = (requested_for IS NOT NULL)), CONSTRAINT "ck_checkout_delivery_mode" CHECK (delivery_mode IN ('ASAP', 'SCHEDULED')), CONSTRAINT "checkout_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_checkout_user" ON "checkout"  ("user_id", "created_at") `,
    )
    await queryRunner.query(`CREATE TABLE "order_event" ("id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "order_id" uuid NOT NULL, "event_type" character varying(30) NOT NULL, "from_status" character varying(15), "to_status" character varying(15), "actor_user_id" uuid, "description" character varying(500) NOT NULL, "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_order_event_status_change" CHECK (event_type <> 'STATUS_CHANGED' OR to_status IS NOT NULL), CONSTRAINT "ck_order_event_type" CHECK (event_type IN (
    'CREATED', 'STATUS_CHANGED', 'COURIER_ASSIGNED', 'COURIER_UNASSIGNED',
    'ASSIGNMENT_ACCEPTED', 'NAVIGATION_STARTED', 'PICKUP_VERIFIED', 'DELIVERY_VERIFIED',
    'DELIVERY_FAILED', 'DELIVERY_FAILURE_RESOLVED', 'DELIVERY_REVIEWED',
    'PAYMENT_STATUS_CHANGED', 'PAYOUT_AUTHORIZED', 'PAYOUT_PAID')), CONSTRAINT "order_event_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_order_event_actor" ON "order_event"  ("actor_user_id") WHERE actor_user_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_event_order" ON "order_event"  ("order_id", "created_at") `,
    )
    await queryRunner.query(
      `ALTER TABLE "commission_rule" ADD CONSTRAINT "commission_rule_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "commission_rule" ADD CONSTRAINT "commission_rule_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "platform_promotion" ADD CONSTRAINT "platform_promotion_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item_option" ADD CONSTRAINT "order_item_option_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_item"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item_option" ADD CONSTRAINT "order_item_option_custom_menu_option_id_fkey" FOREIGN KEY ("custom_menu_option_id") REFERENCES "custom_menu_option"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item" ADD CONSTRAINT "order_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item" ADD CONSTRAINT "order_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item" ADD CONSTRAINT "order_item_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotion"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" ADD CONSTRAINT "fk_customer_order_checkout" FOREIGN KEY ("checkout_id", "customer_id") REFERENCES "checkout"("id","user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" ADD CONSTRAINT "customer_order_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" ADD CONSTRAINT "customer_order_food_platform_promotion_id_fkey" FOREIGN KEY ("food_platform_promotion_id") REFERENCES "platform_promotion"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" ADD CONSTRAINT "customer_order_delivery_platform_promotion_id_fkey" FOREIGN KEY ("delivery_platform_promotion_id") REFERENCES "platform_promotion"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "checkout" ADD CONSTRAINT "checkout_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "checkout" ADD CONSTRAINT "checkout_payment_method_code_fkey" FOREIGN KEY ("payment_method_code") REFERENCES "platform_payment_method"("code") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_event" ADD CONSTRAINT "order_event_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_event" ADD CONSTRAINT "order_event_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_event" DROP CONSTRAINT "order_event_actor_user_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "order_event" DROP CONSTRAINT "order_event_order_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "checkout" DROP CONSTRAINT "checkout_payment_method_code_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "checkout" DROP CONSTRAINT "checkout_user_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "customer_order" DROP CONSTRAINT "customer_order_delivery_platform_promotion_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" DROP CONSTRAINT "customer_order_food_platform_promotion_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" DROP CONSTRAINT "customer_order_restaurant_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_order" DROP CONSTRAINT "fk_customer_order_checkout"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item" DROP CONSTRAINT "order_item_promotion_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "order_item" DROP CONSTRAINT "order_item_product_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "order_item" DROP CONSTRAINT "order_item_order_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "order_item_option" DROP CONSTRAINT "order_item_option_custom_menu_option_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_item_option" DROP CONSTRAINT "order_item_option_order_item_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "platform_promotion" DROP CONSTRAINT "platform_promotion_created_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "commission_rule" DROP CONSTRAINT "commission_rule_created_by_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "commission_rule" DROP CONSTRAINT "commission_rule_city_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."ix_order_event_order"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_event_actor"`)
    await queryRunner.query(`DROP TABLE "order_event"`)
    await queryRunner.query(`DROP INDEX "public"."ix_checkout_user"`)
    await queryRunner.query(`DROP TABLE "checkout"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_checkout"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_customer"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_restaurant"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_status"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_food_promo"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_delivery_promo"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_order_restaurant_queue"`)
    await queryRunner.query(`DROP TABLE "customer_order"`)
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'courier_net_amount', 'customer_order'],
    )
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'restaurant_net_amount', 'customer_order'],
    )
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'delivery_commission_amount', 'customer_order'],
    )
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'food_commission_amount', 'customer_order'],
    )
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'total_amount', 'customer_order'],
    )
    await queryRunner.query(`DROP INDEX "public"."ix_order_item_order"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_item_product"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_item_promotion"`)
    await queryRunner.query(`DROP TABLE "order_item"`)
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "database" = current_database() AND "schema" = current_schema() AND "table" = $3`,
      ['GENERATED_COLUMN', 'line_total', 'order_item'],
    )
    await queryRunner.query(`DROP INDEX "public"."ix_order_item_option_item"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_item_option_option"`)
    await queryRunner.query(`DROP TABLE "order_item_option"`)
    await queryRunner.query(`DROP INDEX "public"."ix_platform_promotion_current"`)
    await queryRunner.query(`DROP TABLE "platform_promotion"`)
    await queryRunner.query(`DROP TABLE "platform_payment_method"`)
    await queryRunner.query(`DROP TABLE "commission_rule"`)
  }
}
