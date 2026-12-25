import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
} from 'typeorm'
import { Review } from './review.entity.js'

export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number]
export const MAX_PHOTOS = 3
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024

/** Foto de una reseña (schema.sql §10): la ruta del objeto en el almacenamiento, no el archivo. */
@Entity({ name: 'review_photo' })
@Unique('uq_review_photo_order', ['reviewId', 'sortOrder'])
@Check('ck_review_photo_order', 'sort_order BETWEEN 1 AND 3')
@Check('ck_review_photo_type', `content_type IN ('image/jpeg', 'image/png', 'image/webp')`)
@Check('ck_review_photo_size', 'size_bytes > 0 AND size_bytes <= 8388608')
export class ReviewPhoto {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'review_photo_pkey' })
  id: string

  @Column({ type: 'uuid' })
  reviewId: string

  @ManyToOne(() => Review, (review) => review.photos, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'review_id', foreignKeyConstraintName: 'review_photo_review_id_fkey' })
  review?: Relation<Review>

  @Column({ type: 'smallint' })
  sortOrder: number

  @Column({ type: 'varchar', length: 300 })
  storageKey: string

  @Column({ type: 'varchar', length: 20 })
  contentType: PhotoContentType

  @Column({ type: 'integer' })
  sizeBytes: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
