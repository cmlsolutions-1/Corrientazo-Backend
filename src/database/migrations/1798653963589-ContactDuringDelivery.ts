import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades del bloque B de la Fase 11
 * (contacto durante la entrega) y revisada contra docs/database/schema.sql: `app_user.phone`, el
 * detalle de vivienda de `customer_address` y `delivery`, `order_chat_message`, `order_chat_read`
 * y `delivery_call_attempt`. Los triggers van en ContactDuringDeliveryTriggers.
 */
export class ContactDuringDelivery1798653963589 implements MigrationInterface {
  name = 'ContactDuringDelivery1798653963589'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "delivery_call_attempt" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "courier_id" uuid NOT NULL, "attempted_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "delivery_call_attempt_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_delivery_call_attempt_order" ON "delivery_call_attempt"  ("order_id", "attempted_at") `,
    )
    await queryRunner.query(
      `CREATE TABLE "order_chat_message" ("id" BIGSERIAL NOT NULL, "order_id" uuid NOT NULL, "author_user_id" uuid NOT NULL, "author_role" character varying(20) NOT NULL, "quick_reply" character varying(30), "body" character varying(500) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_order_chat_message_body" CHECK (char_length(btrim(body)) >= 1), CONSTRAINT "ck_order_chat_message_role" CHECK (author_role IN ('CUSTOMER', 'COURIER')), CONSTRAINT "order_chat_message_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_order_chat_message_order" ON "order_chat_message"  ("order_id", "id") `,
    )
    await queryRunner.query(
      `CREATE TABLE "order_chat_read" ("order_id" uuid NOT NULL, "user_id" uuid NOT NULL, "last_read_message_id" bigint NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "order_chat_read_pkey" PRIMARY KEY ("order_id", "user_id"))`,
    )
    await queryRunner.query(`ALTER TABLE "app_user" ADD "phone" character varying(10)`)
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD "housing_type" character varying(12)`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD "complex_name" character varying(120)`,
    )
    await queryRunner.query(`ALTER TABLE "customer_address" ADD "tower" character varying(30)`)
    await queryRunner.query(`ALTER TABLE "customer_address" ADD "apartment" character varying(30)`)
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD "gate_instructions" character varying(300)`,
    )
    await queryRunner.query(`ALTER TABLE "delivery" ADD "housing_type" character varying(12)`)
    await queryRunner.query(`ALTER TABLE "delivery" ADD "complex_name" character varying(120)`)
    await queryRunner.query(`ALTER TABLE "delivery" ADD "tower" character varying(30)`)
    await queryRunner.query(`ALTER TABLE "delivery" ADD "apartment" character varying(30)`)
    await queryRunner.query(`ALTER TABLE "delivery" ADD "gate_instructions" character varying(300)`)
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "ck_app_user_phone" CHECK (phone IS NULL OR phone ~ '^(3[0-9]{9}|60[1-8][0-9]{7})$')`,
    )
    await queryRunner.query(
      `ALTER TABLE "customer_address" ADD CONSTRAINT "ck_customer_address_housing_type" CHECK (housing_type IS NULL OR housing_type IN ('HOUSE', 'APARTMENT', 'COMPLEX', 'OFFICE'))`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery" ADD CONSTRAINT "ck_delivery_housing_type" CHECK (housing_type IS NULL OR housing_type IN ('HOUSE', 'APARTMENT', 'COMPLEX', 'OFFICE'))`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_call_attempt" ADD CONSTRAINT "delivery_call_attempt_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "delivery"("order_id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_call_attempt" ADD CONSTRAINT "delivery_call_attempt_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "courier"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_message" ADD CONSTRAINT "order_chat_message_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_message" ADD CONSTRAINT "order_chat_message_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_read" ADD CONSTRAINT "order_chat_read_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_read" ADD CONSTRAINT "order_chat_read_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_chat_read" DROP CONSTRAINT "order_chat_read_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_read" DROP CONSTRAINT "order_chat_read_order_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_message" DROP CONSTRAINT "order_chat_message_author_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "order_chat_message" DROP CONSTRAINT "order_chat_message_order_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_call_attempt" DROP CONSTRAINT "delivery_call_attempt_courier_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "delivery_call_attempt" DROP CONSTRAINT "delivery_call_attempt_order_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "delivery" DROP CONSTRAINT "ck_delivery_housing_type"`)
    await queryRunner.query(
      `ALTER TABLE "customer_address" DROP CONSTRAINT "ck_customer_address_housing_type"`,
    )
    await queryRunner.query(`ALTER TABLE "app_user" DROP CONSTRAINT "ck_app_user_phone"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP COLUMN "gate_instructions"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP COLUMN "apartment"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP COLUMN "tower"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP COLUMN "complex_name"`)
    await queryRunner.query(`ALTER TABLE "delivery" DROP COLUMN "housing_type"`)
    await queryRunner.query(`ALTER TABLE "customer_address" DROP COLUMN "gate_instructions"`)
    await queryRunner.query(`ALTER TABLE "customer_address" DROP COLUMN "apartment"`)
    await queryRunner.query(`ALTER TABLE "customer_address" DROP COLUMN "tower"`)
    await queryRunner.query(`ALTER TABLE "customer_address" DROP COLUMN "complex_name"`)
    await queryRunner.query(`ALTER TABLE "customer_address" DROP COLUMN "housing_type"`)
    await queryRunner.query(`ALTER TABLE "app_user" DROP COLUMN "phone"`)
    await queryRunner.query(`DROP TABLE "order_chat_read"`)
    await queryRunner.query(`DROP INDEX "public"."ix_order_chat_message_order"`)
    await queryRunner.query(`DROP TABLE "order_chat_message"`)
    await queryRunner.query(`DROP INDEX "public"."ix_delivery_call_attempt_order"`)
    await queryRunner.query(`DROP TABLE "delivery_call_attempt"`)
  }
}
