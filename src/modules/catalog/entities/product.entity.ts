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
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { ProductAllergen } from './product-allergen.entity.js'
import { ProductIngredient } from './product-ingredient.entity.js'

export const PRODUCT_TYPES = ['DISH', 'COMBO'] as const
export type ProductType = (typeof PRODUCT_TYPES)[number]

/**
 * Producto del catálogo (schema.sql §4, `product`). `meal_service` decide el horario que lo
 * gobierna y `product_type` si es plato o combo (decisión 2, ADR-11).
 */
@Entity({ name: 'product' })
// Destino de la FK compuesta de `promotion` (la promoción y su producto son del mismo restaurante).
@Unique('uq_product_id_restaurant', ['id', 'restaurantId'])
@Check('ck_product_name', 'char_length(btrim(name)) > 0')
@Check('ck_product_meal_service', `meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`)
@Check('ck_product_type', `product_type IN ('DISH', 'COMBO')`)
@Check('ck_product_price', 'price > 0')
@Check('ck_product_stock', 'stock >= 0')
@Check('ck_product_prep_minutes', 'prep_minutes > 0')
@Index('ix_product_restaurant', ['restaurantId'])
@Index('ix_product_catalog', ['restaurantId', 'mealService'], { where: 'active AND NOT sold_out' })
export class Product {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'product_pkey' })
  id: string

  @Column({ type: 'uuid' })
  restaurantId: string

  @ManyToOne(() => Restaurant)
  @JoinColumn({ name: 'restaurant_id', foreignKeyConstraintName: 'product_restaurant_id_fkey' })
  restaurant?: Restaurant

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 1000, default: '' })
  description: string

  @Column({ type: 'varchar', length: 500, nullable: true })
  imageUrl: string | null

  @Column({ type: 'varchar', length: 10 })
  mealService: MealService

  @Column({ type: 'varchar', length: 10, default: 'DISH' })
  productType: ProductType

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  price: bigint

  @Column({ type: 'integer', default: 0 })
  stock: number

  @Column({ type: 'smallint', default: 30 })
  prepMinutes: number

  /** false = oculto por el restaurante. */
  @Column({ type: 'boolean', default: true })
  active: boolean

  /** "Agotado": lo marca el restaurante; el catálogo público lo excluye. */
  @Column({ type: 'boolean', default: false })
  soldOut: boolean

  @Column({ type: 'boolean', default: true })
  allowsScheduling: boolean

  @OneToMany(() => ProductIngredient, (ingredient) => ingredient.product)
  ingredients?: Relation<ProductIngredient[]>

  @OneToMany(() => ProductAllergen, (allergen) => allergen.product)
  allergens?: Relation<ProductAllergen[]>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_product_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
