import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Escrita a mano: lo que TypeORM no genera para las tablas de reseñas y notificaciones
 * (schema.sql §11, §12 y §13):
 * - `trg_review_updated_at` (review_photo y notification no tienen updated_at).
 * - `ix_notification_user` con `created_at DESC` (TypeORM solo lo declara ASC).
 * - La vista `v_restaurant_rating`: calificación derivada, solo de reseñas no ocultas.
 */
export class ReviewsNotificationsTriggers1798160600000 implements MigrationInterface {
  name = 'ReviewsNotificationsTriggers1798160600000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TRIGGER trg_review_updated_at BEFORE UPDATE ON review
       FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`,
    )
    await queryRunner.query('DROP INDEX ix_notification_user')
    await queryRunner.query(
      'CREATE INDEX ix_notification_user ON notification (user_id, created_at DESC)',
    )
    await queryRunner.query(
      `CREATE VIEW v_restaurant_rating AS
       SELECT o.restaurant_id,
              round(avg(r.food_rating), 1)     AS food_rating_avg,
              round(avg(r.delivery_rating), 1) AS delivery_rating_avg,
              count(*)                         AS review_count
       FROM review r
       JOIN customer_order o ON o.id = r.order_id
       WHERE NOT r.hidden
       GROUP BY o.restaurant_id`,
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP VIEW v_restaurant_rating')
    await queryRunner.query('DROP INDEX ix_notification_user')
    await queryRunner.query(
      'CREATE INDEX ix_notification_user ON notification (user_id, created_at)',
    )
    await queryRunner.query('DROP TRIGGER trg_review_updated_at ON review')
  }
}
