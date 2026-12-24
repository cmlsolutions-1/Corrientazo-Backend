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
  UpdateDateColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { Promotion } from '../../catalog/entities/promotion.entity.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { CartItemOption } from './cart-item-option.entity.js'
import { Cart } from './cart.entity.js'

export const CART_ITEM_TYPES = ['PRODUCT', 'PROMOTION', 'CUSTOM_MEAL'] as const
export type CartItemType = (typeof CART_ITEM_TYPES)[number]

/**
 * Línea del carrito (schema.sql §5, `cart_item`), de tres tipos (`ck_cart_item_kind`):
 * - PRODUCT: un producto (con su promoción ligada vigente, si la hay);
 * - PROMOTION: una promoción independiente;
 * - CUSTOM_MEAL: una comida al gusto (restaurante + servicio + opciones en `cart_item_option`).
 */
@Entity({ name: 'cart_item' })
@Check('ck_cart_item_type', `item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')`)
@Check(
  'ck_cart_item_meal',
  `meal_service IS NULL OR meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`,
)
@Check('ck_cart_item_quantity', 'quantity > 0')
@Check('ck_cart_item_price', 'unit_price > 0')
@Check(
  'ck_cart_item_kind',
  `(item_type = 'PRODUCT'     AND product_id IS NOT NULL AND promotion_id IS NULL
                                AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL
                                AND restaurant_id IS NULL AND meal_service IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND restaurant_id IS NOT NULL AND meal_service IS NOT NULL
                                AND product_id IS NULL AND promotion_id IS NULL)`,
)
@Index('ix_cart_item_cart', ['cartId'])
@Index('uq_cart_item_product', ['cartId', 'productId'], {
  unique: true,
  where: 'product_id IS NOT NULL',
})
@Index('uq_cart_item_promotion', ['cartId', 'promotionId'], {
  unique: true,
  where: 'promotion_id IS NOT NULL',
})
@Index('ix_cart_item_product_fk', ['productId'], { where: 'product_id IS NOT NULL' })
@Index('ix_cart_item_promotion_fk', ['promotionId'], { where: 'promotion_id IS NOT NULL' })
@Index('ix_cart_item_restaurant_fk', ['restaurantId'], { where: 'restaurant_id IS NOT NULL' })
export class CartItem {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'cart_item_pkey' })
  id: string

  @Column({ type: 'uuid' })
  cartId: string

  @ManyToOne(() => Cart, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cart_id', foreignKeyConstraintName: 'cart_item_cart_id_fkey' })
  cart?: Cart

  @Column({ type: 'varchar', length: 12 })
  itemType: CartItemType

  @Column({ type: 'uuid', nullable: true })
  productId: string | null

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'cart_item_product_id_fkey' })
  product?: Product | null

  @Column({ type: 'uuid', nullable: true })
  promotionId: string | null

  @ManyToOne(() => Promotion, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'promotion_id', foreignKeyConstraintName: 'cart_item_promotion_id_fkey' })
  promotion?: Promotion | null

  /** Solo CUSTOM_MEAL. */
  @Column({ type: 'uuid', nullable: true })
  restaurantId: string | null

  @ManyToOne(() => Restaurant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'restaurant_id', foreignKeyConstraintName: 'cart_item_restaurant_id_fkey' })
  restaurant?: Restaurant | null

  /** Solo CUSTOM_MEAL. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  mealService: MealService | null

  @Column({ type: 'integer' })
  quantity: number

  /** Precio visto al agregar; el checkout lo recotiza (schema.sql §5). */
  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  unitPrice: bigint

  @Column({ type: 'varchar', length: 300, default: '' })
  note: string

  @OneToMany(() => CartItemOption, (option) => option.cartItem)
  options?: Array<Relation<CartItemOption>>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_cart_item_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
