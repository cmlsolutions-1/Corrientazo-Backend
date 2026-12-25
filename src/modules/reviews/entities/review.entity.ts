import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { ReviewPhoto } from './review-photo.entity.js'

/**
 * Reseña verificada de un pedido entregado (schema.sql §10). El cliente y el restaurante salen del
 * pedido. `hidden` y `moderated_*` son la decisión del admin sobre un reporte (decisión 9).
 */
@Entity({ name: 'review' })
@Unique('uq_review_order', ['orderId'])
@Check('ck_review_food_rating', 'food_rating BETWEEN 1 AND 5')
@Check('ck_review_delivery_rating', 'delivery_rating BETWEEN 1 AND 5')
@Check('ck_review_comment', 'char_length(btrim(comment)) > 0')
@Check('ck_review_response', '(restaurant_response IS NULL) = (responded_at IS NULL)')
@Check('ck_review_moderation', '(moderated_at IS NULL) = (moderated_by_user_id IS NULL)')
@Index('ix_review_reported', ['reportedAt'], {
  where: 'reported_at IS NOT NULL AND moderated_at IS NULL',
})
export class Review {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'review_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'review_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'smallint' })
  foodRating: number

  @Column({ type: 'smallint' })
  deliveryRating: number

  @Column({ type: 'varchar', length: 2000 })
  comment: string

  /** "Recomienda: …". */
  @Column({ type: 'varchar', length: 300, nullable: true })
  recommendations: string | null

  /** Respuesta pública del restaurante (una sola). */
  @Column({ type: 'varchar', length: 2000, nullable: true })
  restaurantResponse: string | null

  @Column({ type: 'timestamptz', nullable: true })
  respondedAt: Date | null

  /** Reportada por el restaurante (NULL = sin reporte). */
  @Column({ type: 'timestamptz', nullable: true })
  reportedAt: Date | null

  @Column({ type: 'boolean', default: false })
  hidden: boolean

  @Column({ type: 'timestamptz', nullable: true })
  moderatedAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  moderatedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'moderated_by_user_id',
    foreignKeyConstraintName: 'review_moderated_by_user_id_fkey',
  })
  moderatedBy?: Relation<AppUser> | null

  @OneToMany(() => ReviewPhoto, (photo) => photo.review)
  photos?: Relation<ReviewPhoto>[]

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_review_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
