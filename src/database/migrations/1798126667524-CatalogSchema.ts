import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` (Fase 3: catálogo y oferta) y revisada contra
 * docs/database/schema.sql §4: tipos (identity smallint, numeric(12,0), date), defaults, PK
 * (incluidas las compuestas de ingredientes y alérgenos), UNIQUE, CHECK (también
 * `ck_promotion_kind`), índices parciales (`ix_product_catalog`, `uq_promotion_product`,
 * `ix_promotion_current`, `ix_custom_menu_option_restaurant`) y FK, con la compuesta
 * `fk_promotion_product`. No se modificó el SQL generado. Única diferencia cosmética: los
 * defaults numéricos entre comillas ('0', '30').
 */
export class CatalogSchema1798126667524 implements MigrationInterface {
  name = 'CatalogSchema1798126667524'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "allergen" ("id" smallint GENERATED ALWAYS AS IDENTITY NOT NULL, "name" character varying(60) NOT NULL, CONSTRAINT "uq_allergen_name" UNIQUE ("name"), CONSTRAINT "allergen_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "menu_option_group" ("id" smallint GENERATED ALWAYS AS IDENTITY NOT NULL, "meal_service" character varying(10) NOT NULL, "name" character varying(40) NOT NULL, "sort_order" smallint NOT NULL, CONSTRAINT "uq_menu_option_group" UNIQUE ("meal_service", "name"), CONSTRAINT "ck_menu_option_group_meal" CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "menu_option_group_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "custom_menu_option" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_id" uuid NOT NULL, "option_group_id" smallint NOT NULL, "name" character varying(120) NOT NULL, "description" character varying(500) NOT NULL DEFAULT '', "price" numeric(12,0) NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_custom_menu_option_price" CHECK (price > 0), CONSTRAINT "ck_custom_menu_option_name" CHECK (char_length(btrim(name)) > 0), CONSTRAINT "custom_menu_option_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_custom_menu_option_group" ON "custom_menu_option"  ("option_group_id") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_custom_menu_option_restaurant" ON "custom_menu_option"  ("restaurant_id", "option_group_id") WHERE active`,
    )
    await queryRunner.query(
      `CREATE TABLE "product_ingredient" ("product_id" uuid NOT NULL, "sort_order" smallint NOT NULL, "name" character varying(80) NOT NULL, CONSTRAINT "ck_product_ingredient_order" CHECK (sort_order > 0), CONSTRAINT "pk_product_ingredient" PRIMARY KEY ("product_id", "sort_order"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "product" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "description" character varying(1000) NOT NULL DEFAULT '', "image_url" character varying(500), "meal_service" character varying(10) NOT NULL, "product_type" character varying(10) NOT NULL DEFAULT 'DISH', "price" numeric(12,0) NOT NULL, "stock" integer NOT NULL DEFAULT '0', "prep_minutes" smallint NOT NULL DEFAULT '30', "active" boolean NOT NULL DEFAULT true, "sold_out" boolean NOT NULL DEFAULT false, "allows_scheduling" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_product_id_restaurant" UNIQUE ("id", "restaurant_id"), CONSTRAINT "ck_product_prep_minutes" CHECK (prep_minutes > 0), CONSTRAINT "ck_product_stock" CHECK (stock >= 0), CONSTRAINT "ck_product_price" CHECK (price > 0), CONSTRAINT "ck_product_type" CHECK (product_type IN ('DISH', 'COMBO')), CONSTRAINT "ck_product_meal_service" CHECK (meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "ck_product_name" CHECK (char_length(btrim(name)) > 0), CONSTRAINT "product_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_product_catalog" ON "product"  ("restaurant_id", "meal_service") WHERE active AND NOT sold_out`,
    )
    await queryRunner.query(`CREATE INDEX "ix_product_restaurant" ON "product"  ("restaurant_id") `)
    await queryRunner.query(
      `CREATE TABLE "product_allergen" ("product_id" uuid NOT NULL, "allergen_id" smallint NOT NULL, CONSTRAINT "pk_product_allergen" PRIMARY KEY ("product_id", "allergen_id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_product_allergen_allergen" ON "product_allergen"  ("allergen_id") `,
    )
    await queryRunner.query(`CREATE TABLE "promotion" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "restaurant_id" uuid NOT NULL, "product_id" uuid, "name" character varying(120) NOT NULL, "description" character varying(1000), "image_url" character varying(500), "meal_service" character varying(10), "original_price" numeric(12,0), "promo_price" numeric(12,0) NOT NULL, "starts_on" date NOT NULL, "ends_on" date NOT NULL, "active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_promotion_kind" CHECK ((product_id IS NOT NULL
       AND original_price IS NULL AND meal_service IS NULL
       AND description IS NULL AND image_url IS NULL)
    OR
    (product_id IS NULL
       AND original_price IS NOT NULL AND meal_service IS NOT NULL
       AND description IS NOT NULL AND promo_price < original_price)), CONSTRAINT "ck_promotion_meal" CHECK (meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "ck_promotion_dates" CHECK (ends_on >= starts_on), CONSTRAINT "ck_promotion_price" CHECK (promo_price > 0), CONSTRAINT "ck_promotion_name" CHECK (char_length(btrim(name)) > 0), CONSTRAINT "promotion_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_promotion_current" ON "promotion"  ("restaurant_id", "starts_on", "ends_on") WHERE active`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_promotion_product" ON "promotion"  ("product_id") WHERE product_id IS NOT NULL`,
    )
    await queryRunner.query(
      `ALTER TABLE "custom_menu_option" ADD CONSTRAINT "custom_menu_option_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "custom_menu_option" ADD CONSTRAINT "custom_menu_option_option_group_id_fkey" FOREIGN KEY ("option_group_id") REFERENCES "menu_option_group"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "product_ingredient" ADD CONSTRAINT "product_ingredient_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "product" ADD CONSTRAINT "product_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "product_allergen" ADD CONSTRAINT "product_allergen_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "product_allergen" ADD CONSTRAINT "product_allergen_allergen_id_fkey" FOREIGN KEY ("allergen_id") REFERENCES "allergen"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "promotion" ADD CONSTRAINT "promotion_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "promotion" ADD CONSTRAINT "fk_promotion_product" FOREIGN KEY ("product_id", "restaurant_id") REFERENCES "product"("id","restaurant_id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "promotion" DROP CONSTRAINT "fk_promotion_product"`)
    await queryRunner.query(
      `ALTER TABLE "promotion" DROP CONSTRAINT "promotion_restaurant_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "product_allergen" DROP CONSTRAINT "product_allergen_allergen_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "product_allergen" DROP CONSTRAINT "product_allergen_product_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "product" DROP CONSTRAINT "product_restaurant_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "product_ingredient" DROP CONSTRAINT "product_ingredient_product_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "custom_menu_option" DROP CONSTRAINT "custom_menu_option_option_group_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "custom_menu_option" DROP CONSTRAINT "custom_menu_option_restaurant_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."uq_promotion_product"`)
    await queryRunner.query(`DROP INDEX "public"."ix_promotion_current"`)
    await queryRunner.query(`DROP TABLE "promotion"`)
    await queryRunner.query(`DROP INDEX "public"."ix_product_allergen_allergen"`)
    await queryRunner.query(`DROP TABLE "product_allergen"`)
    await queryRunner.query(`DROP INDEX "public"."ix_product_restaurant"`)
    await queryRunner.query(`DROP INDEX "public"."ix_product_catalog"`)
    await queryRunner.query(`DROP TABLE "product"`)
    await queryRunner.query(`DROP TABLE "product_ingredient"`)
    await queryRunner.query(`DROP INDEX "public"."ix_custom_menu_option_restaurant"`)
    await queryRunner.query(`DROP INDEX "public"."ix_custom_menu_option_group"`)
    await queryRunner.query(`DROP TABLE "custom_menu_option"`)
    await queryRunner.query(`DROP TABLE "menu_option_group"`)
    await queryRunner.query(`DROP TABLE "allergen"`)
  }
}
