import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { Promotion } from '../../catalog/entities/promotion.entity.js'
import type { CartItemType } from '../../customer-account/entities/cart-item.entity.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { CustomerOrder } from './customer-order.entity.js'
import { OrderItemOption } from './order-item-option.entity.js'

/**
 * Línea del pedido (schema.sql §7, `order_item`) con copias del nombre, el servicio y el precio
 * al confirmar. Un PRODUCT guarda además la promoción ligada si fijó el precio.
 */
@Entity({ name: 'order_item' })
@Check('ck_order_item_type', `item_type IN ('PRODUCT', 'PROMOTION', 'CUSTOM_MEAL')`)
@Check('ck_order_item_meal', `meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`)
@Check('ck_order_item_price', 'unit_price > 0')
@Check('ck_order_item_quantity', 'quantity > 0')
@Check(
  'ck_order_item_kind',
  `(item_type = 'PRODUCT'     AND product_id IS NOT NULL)
    OR (item_type = 'PROMOTION'   AND promotion_id IS NOT NULL AND product_id IS NULL)
    OR (item_type = 'CUSTOM_MEAL' AND product_id IS NULL AND promotion_id IS NULL)`,
)
@Index('ix_order_item_order', ['orderId'])
@Index('ix_order_item_product', ['productId'], { where: 'product_id IS NOT NULL' })
@Index('ix_order_item_promotion', ['promotionId'], { where: 'promotion_id IS NOT NULL' })
export class OrderItem {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'order_item_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder, (order) => order.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_item_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'varchar', length: 12 })
  itemType: CartItemType

  @Column({ type: 'uuid', nullable: true })
  productId: string | null

  @ManyToOne(() => Product)
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'order_item_product_id_fkey' })
  product?: Product | null

  /** Promoción aplicada, si la hubo. */
  @Column({ type: 'uuid', nullable: true })
  promotionId: string | null

  @ManyToOne(() => Promotion)
  @JoinColumn({ name: 'promotion_id', foreignKeyConstraintName: 'order_item_promotion_id_fkey' })
  promotion?: Promotion | null

  @Column({ type: 'varchar', length: 160 })
  itemName: string

  @Column({ type: 'varchar', length: 10 })
  mealService: MealService

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  unitPrice: bigint

  @Column({ type: 'integer' })
  quantity: number

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: moneyTransformer,
    generatedType: 'STORED',
    asExpression: 'unit_price * quantity',
    insert: false,
    update: false,
  })
  lineTotal: bigint

  @Column({ type: 'varchar', length: 300, default: '' })
  note: string

  @OneToMany(() => OrderItemOption, (option) => option.orderItem)
  options?: Array<Relation<OrderItemOption>>
}
