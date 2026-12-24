import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` (Fase 4: cuenta del cliente y carrito) y revisada
 * contra docs/database/schema.sql §5 y §6: `customer_address` (CHECK de coordenadas y textos,
 * índice único parcial `uq_customer_address_default`), `cart` (`uq_cart_user`), `cart_item`
 * (`ck_cart_item_kind` y los índices parciales), `cart_item_option` (PK compuesta) y
 * `delivery_fee_tier`, con sus FK y ON DELETE CASCADE. No se modificó el SQL generado.
 *
 * Diferencia: `uq_delivery_fee_tier` sale como UNIQUE normal porque TypeORM no sabe declarar
 * NULLS NOT DISTINCT; la migración escrita a mano CustomerAccountTriggers lo recrea como en
 * schema.sql. `saved_payment_method` no se crea: la billetera depende de D-11.
 */
export class CustomerAccountSchema1798141028087 implements MigrationInterface {
  name = 'CustomerAccountSchema1798141028087'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "cart" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_cart_user" UNIQUE ("user_id"), CONSTRAINT "cart_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(`CREATE TABLE "cart_item" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "cart_id" uuid NOT NULL, "item_type" character varying(12) NOT NULL, "product_id" uuid, "promotion_id" uuid, "restaurant_id" uuid, "meal_service" character varying(10), "quantity" integer NOT NULL, "unit_price" numeric(12,0) NOT NULL, "note" character varying(300) NOT NULL DEFAULT '', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_cart_item_kind" CHECK ((item_type = 'PRODUCT'     AND product_id IS NOT NULL AND promotion_id IS NULL
                                AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL
                                AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND restaurant_id IS NOT NULL AND meal_service IS NOT NULL
                                AND product_id IS NULL AND promotion_id IS NULL)), CONSTRAINT "ck_cart_item_price" CHECK (unit_price > 0), CONSTRAINT "ck_cart_item_quantity" CHECK (quantity > 0), CONSTRAINT "ck_cart_item_meal" CHECK (meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')), CONSTRAINT "ck_cart_item_type" CHECK (item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')), CONSTRAINT "cart_item_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE INDEX "ix_cart_item_restaurant_fk" ON "cart_item"  ("restaurant_id") WHERE restaurant_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_cart_item_promotion_fk" ON "cart_item"  ("promotion_id") WHERE promotion_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_cart_item_product_fk" ON "cart_item"  ("product_id") WHERE product_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_cart_item_promotion" ON "cart_item"  ("cart_id", "promotion_id") WHERE promotion_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_cart_item_product" ON "cart_item"  ("cart_id", "product_id") WHERE product_id IS NOT NULL`,
    )
    await queryRunner.query(`CREATE INDEX "ix_cart_item_cart" ON "cart_item"  ("cart_id") `)
    await queryRunner.query(
      `CREATE TABLE "cart_item_option" ("cart_item_id" uuid NOT NULL, "custom_menu_option_id" uuid NOT NULL, CONSTRAINT "pk_cart_item_option" PRIMARY KEY ("cart_item_id", "custom_menu_option_id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_cart_item_option_option" ON "cart_item_option"  ("custom_menu_option_id") `,
    )
    await queryRunner.query(`CREATE TABLE "customer_address" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "city_id" uuid NOT NULL, "label" character varying(60) NOT NULL, "sector" character varying(120) NOT NULL, "address_line" character varying(200) NOT NULL, "reference" character varying(300) NOT NULL DEFAULT '', "latitude" numeric(9,6), "longitude" numeric(9,6), "is_default" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_customer_address_text" CHECK (char_length(btrim(label)) > 0
     AND char_length(btrim(sector)) > 0
     AND char_length(btrim(address_line)) > 0), CONSTRAINT "ck_customer_address_coords" CHECK ((latitude IS NULL) = (longitude IS NULL)), CONSTRAINT "customer_address_pkey" PRIMARY KEY ("id"))`)
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_customer_address_default" ON "customer_address"  ("user_id") WHERE is_default`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_address_city" ON "customer_address"  ("city_id") `,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_customer_address_user" ON "customer_address"  ("user_id") `,
    )
    await queryRunner.query(
      `CREATE TABLE "delivery_fee_tier" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "city_id" uuid, "max_km" numeric(5,2) NOT NULL, "fee" numeric(12,0) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_delivery_fee_tier" UNIQUE ("city_id", "max_km"), CONSTRAINT "ck_delivery_fee_tier_fee" CHECK (fee >= 0), CONSTRAINT "ck_delivery_fee_tier_km" CHECK (max_km > 0), CONSTRAINT "delivery_fee_tier_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart" ADD CONSTRAINT "cart_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item" ADD CONSTRAINT "cart_item_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "cart"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item" ADD CONSTRAINT "cart_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item" ADD CONSTRAINT "cart_item_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotion"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item" ADD CONSTRAINT "cart_item_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurant"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item_option" ADD CONSTRAINT "cart_item_option_cart_item_id_fkey" FOREIGN KEY ("cart_item_id") REFERENCES "cart_item"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item_option" ADD CONSTRAINT "cart_item_option_custom_menu_option_id_fkey" FOREIGN KEY ("custom_menu_option_id") REFERENCES "custom_menu_option"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD CONSTRAINT "customer_address_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD CONSTRAINT "customer_address_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_fee_tier" ADD CONSTRAINT "delivery_fee_tier_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "city"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "delivery_fee_tier" DROP CONSTRAINT "delivery_fee_tier_city_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" DROP CONSTRAINT "customer_address_city_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" DROP CONSTRAINT "customer_address_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item_option" DROP CONSTRAINT "cart_item_option_custom_menu_option_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item_option" DROP CONSTRAINT "cart_item_option_cart_item_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "cart_item" DROP CONSTRAINT "cart_item_restaurant_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "cart_item" DROP CONSTRAINT "cart_item_promotion_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "cart_item" DROP CONSTRAINT "cart_item_product_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "cart_item" DROP CONSTRAINT "cart_item_cart_id_fkey"`)
    await queryRunner.query(`ALTER TABLE "cart" DROP CONSTRAINT "cart_user_id_fkey"`)
    await queryRunner.query(`DROP TABLE "delivery_fee_tier"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_address_user"`)
    await queryRunner.query(`DROP INDEX "public"."ix_customer_address_city"`)
    await queryRunner.query(`DROP INDEX "public"."uq_customer_address_default"`)
    await queryRunner.query(`DROP TABLE "customer_address"`)
    await queryRunner.query(`DROP INDEX "public"."ix_cart_item_option_option"`)
    await queryRunner.query(`DROP TABLE "cart_item_option"`)
    await queryRunner.query(`DROP INDEX "public"."ix_cart_item_cart"`)
    await queryRunner.query(`DROP INDEX "public"."uq_cart_item_product"`)
    await queryRunner.query(`DROP INDEX "public"."uq_cart_item_promotion"`)
    await queryRunner.query(`DROP INDEX "public"."ix_cart_item_product_fk"`)
    await queryRunner.query(`DROP INDEX "public"."ix_cart_item_promotion_fk"`)
    await queryRunner.query(`DROP INDEX "public"."ix_cart_item_restaurant_fk"`)
    await queryRunner.query(`DROP TABLE "cart_item"`)
    await queryRunner.query(`DROP TABLE "cart"`)
  }
}
