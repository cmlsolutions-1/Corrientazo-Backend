import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { Product } from './product.entity.js'

/**
 * Promoción de un restaurante (schema.sql §4, `promotion`), en dos variantes (`ck_promotion_kind`):
 * - ligada a un producto: hereda descripción, imagen, servicio, precio original e inventario;
 * - independiente: define todos sus datos y no maneja inventario.
 */
@Entity({ name: 'promotion' })
@Check('ck_promotion_name', 'char_length(btrim(name)) > 0')
@Check('ck_promotion_price', 'promo_price > 0')
@Check('ck_promotion_dates', 'ends_on >= starts_on')
@Check(
  'ck_promotion_meal',
  `meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`,
)
@Check(
  'ck_promotion_kind',
  `(product_id IS NOT NULL
       AND original_price IS NULL AND meal_service IS NULL
       AND description IS NULL AND image_url IS NULL)
    OR
    (product_id IS NULL
       AND original_price IS NOT NULL AND meal_service IS NOT NULL
       AND description IS NOT NULL AND promo_price < original_price)`,
)
// Máximo una promoción por producto (RN-24).
@Index('uq_promotion_product', ['productId'], { unique: true, where: 'product_id IS NOT NULL' })
@Index('ix_promotion_current', ['restaurantId', 'startsOn', 'endsOn'], { where: 'active' })
export class Promotion {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'promotion_pkey' })
  id: string

  @Column({ type: 'uuid' })
  restaurantId: string

  @ManyToOne(() => Restaurant)
  @JoinColumn({ name: 'restaurant_id', foreignKeyConstraintName: 'promotion_restaurant_id_fkey' })
  restaurant?: Restaurant

  @Column({ type: 'uuid', nullable: true })
  productId: string | null

  // FK compuesta: el producto debe ser del mismo restaurante que la promoción.
  @ManyToOne(() => Product)
  @JoinColumn([
    {
      name: 'product_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'fk_promotion_product',
    },
    {
      name: 'restaurant_id',
      referencedColumnName: 'restaurantId',
      foreignKeyConstraintName: 'fk_promotion_product',
    },
  ])
  product?: Product | null

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null

  @Column({ type: 'varchar', length: 500, nullable: true })
  imageUrl: string | null

  @Column({ type: 'varchar', length: 10, nullable: true })
  mealService: MealService | null

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: moneyTransformer,
  })
  originalPrice: bigint | null

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  promoPrice: bigint

  /** Fechas calendario (`YYYY-MM-DD`); la vigencia es inclusiva en ambos extremos. */
  @Column({ type: 'date' })
  startsOn: string

  @Column({ type: 'date' })
  endsOn: string

  /** false = pausada. */
  @Column({ type: 'boolean', default: true })
  active: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_promotion_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
