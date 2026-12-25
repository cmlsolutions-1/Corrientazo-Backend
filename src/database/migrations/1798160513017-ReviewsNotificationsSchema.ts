import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` desde las entidades de la Fase 8 (reseñas y
 * notificaciones) y revisada contra docs/database/schema.sql §10 y §11: review, review_photo y
 * notification. Coincide con schema.sql. El trigger de updated_at, `ix_notification_user` con
 * `created_at DESC` y la vista `v_restaurant_rating` van en ReviewsNotificationsTriggers.
 */
export class ReviewsNotificationsSchema1798160513017 implements MigrationInterface {
  name = 'ReviewsNotificationsSchema1798160513017'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "notification" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "order_id" uuid, "message" character varying(500) NOT NULL, "read_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "notification_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_notification_order" ON "notification"  ("order_id") WHERE order_id IS NOT NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_notification_unread" ON "notification"  ("user_id") WHERE read_at IS NULL`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_notification_user" ON "notification"  ("user_id", "created_at") `,
    )
    await queryRunner.query(
      `CREATE TABLE "review" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "food_rating" smallint NOT NULL, "delivery_rating" smallint NOT NULL, "comment" character varying(2000) NOT NULL, "recommendations" character varying(300), "restaurant_response" character varying(2000), "responded_at" TIMESTAMP WITH TIME ZONE, "reported_at" TIMESTAMP WITH TIME ZONE, "hidden" boolean NOT NULL DEFAULT false, "moderated_at" TIMESTAMP WITH TIME ZONE, "moderated_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_review_order" UNIQUE ("order_id"), CONSTRAINT "ck_review_moderation" CHECK ((moderated_at IS NULL) = (moderated_by_user_id IS NULL)), CONSTRAINT "ck_review_response" CHECK ((restaurant_response IS NULL) = (responded_at IS NULL)), CONSTRAINT "ck_review_comment" CHECK (char_length(btrim(comment)) > 0), CONSTRAINT "ck_review_delivery_rating" CHECK (delivery_rating BETWEEN 1 AND 5), CONSTRAINT "ck_review_food_rating" CHECK (food_rating BETWEEN 1 AND 5), CONSTRAINT "review_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_review_reported" ON "review"  ("reported_at") WHERE reported_at IS NOT NULL AND moderated_at IS NULL`,
    )
    await queryRunner.query(
      `CREATE TABLE "review_photo" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "review_id" uuid NOT NULL, "sort_order" smallint NOT NULL, "storage_key" character varying(300) NOT NULL, "content_type" character varying(20) NOT NULL, "size_bytes" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_review_photo_order" UNIQUE ("review_id", "sort_order"), CONSTRAINT "ck_review_photo_size" CHECK (size_bytes > 0 AND size_bytes <= 8388608), CONSTRAINT "ck_review_photo_type" CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')), CONSTRAINT "ck_review_photo_order" CHECK (sort_order BETWEEN 1 AND 3), CONSTRAINT "review_photo_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "notification" ADD CONSTRAINT "notification_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "review" ADD CONSTRAINT "review_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "review" ADD CONSTRAINT "review_moderated_by_user_id_fkey" FOREIGN KEY ("moderated_by_user_id") REFERENCES "app_user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "review_photo" ADD CONSTRAINT "review_photo_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "review"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "review_photo" DROP CONSTRAINT "review_photo_review_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "review" DROP CONSTRAINT "review_moderated_by_user_id_fkey"`,
    )
    await queryRunner.query(`ALTER TABLE "review" DROP CONSTRAINT "review_order_id_fkey"`)
    await queryRunner.query(
      `ALTER TABLE "notification" DROP CONSTRAINT "notification_order_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "notification" DROP CONSTRAINT "notification_user_id_fkey"`,
    )
    await queryRunner.query(`DROP TABLE "review_photo"`)
    await queryRunner.query(`DROP INDEX "public"."ix_review_reported"`)
    await queryRunner.query(`DROP TABLE "review"`)
    await queryRunner.query(`DROP INDEX "public"."ix_notification_user"`)
    await queryRunner.query(`DROP INDEX "public"."ix_notification_unread"`)
    await queryRunner.query(`DROP INDEX "public"."ix_notification_order"`)
    await queryRunner.query(`DROP TABLE "notification"`)
  }
}
