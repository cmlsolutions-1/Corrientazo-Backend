import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { PlatformPromotion } from '../../finance/entities/platform-promotion.entity.js'
import { Delivery } from '../../logistics/entities/delivery.entity.js'
import { OrderPayment } from '../../payments/entities/order-payment.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { Checkout } from './checkout.entity.js'
import { OrderItem } from './order-item.entity.js'

export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'ON_THE_WAY',
  'DELIVERED',
  'NOT_RECEIVED',
  'REJECTED',
  'CANCELLED',
] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

/** Estados de la cola del restaurante (`isActiveOrder` del frontend). */
export const ACTIVE_ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'ON_THE_WAY',
] as const satisfies readonly OrderStatus[]

const money = { type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer } as const
/** Columna derivada por la BD (GENERATED ALWAYS … STORED): nunca se escribe desde la app. */
const generated = (asExpression: string) =>
  ({
    ...money,
    generatedType: 'STORED',
    asExpression,
    insert: false,
    update: false,
  }) as const

const FOOD_COMMISSION = 'round(food_subtotal * food_commission_pct / 100)'
const DELIVERY_COMMISSION = 'round(delivery_fee * delivery_commission_pct / 100)'

/**
 * Pedido a un restaurante (schema.sql §7, `customer_order`). Un checkout crea uno por restaurante.
 * Los montos son copias inmutables al confirmar; total, comisiones y netos los calcula la BD con la
 * fórmula de `settlementFor` (columnas generadas). Los descuentos de Corrientazo salen de la
 * comisión (ADR-24): los CHECK impiden un descuento mayor que la comisión que lo financia.
 */
@Entity({ name: 'customer_order' })
@Unique('uq_customer_order_number', ['orderNumber'])
@Check(
  'ck_customer_order_status',
  `status IN (
    'PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY',
    'DELIVERED', 'NOT_RECEIVED', 'REJECTED', 'CANCELLED')`,
)
@Check('ck_customer_order_prep', 'prep_estimate_minutes > 0')
@Check('ck_customer_order_amounts', 'food_subtotal >= 0 AND delivery_fee >= 0')
@Check(
  'ck_customer_order_food_discount',
  `food_discount_amount >= 0
    AND food_discount_amount <= ${FOOD_COMMISSION}
    AND (food_platform_promotion_id IS NULL) = (food_discount_amount = 0)`,
)
@Check(
  'ck_customer_order_delivery_discount',
  `delivery_discount_amount >= 0
    AND delivery_discount_amount <= ${DELIVERY_COMMISSION}
    AND (delivery_platform_promotion_id IS NULL) = (delivery_discount_amount = 0)`,
)
@Check('ck_customer_order_food_pct', 'food_commission_pct     BETWEEN 0 AND 100')
@Check('ck_customer_order_delivery_pct', 'delivery_commission_pct BETWEEN 0 AND 100')
@Check(
  'ck_customer_order_stock_release',
  `stock_released_at IS NULL OR status IN ('REJECTED', 'CANCELLED')`,
)
@Check('ck_customer_order_finances', `finances_posted_at IS NULL OR status = 'DELIVERED'`)
@Index('ix_customer_order_checkout', ['checkoutId'])
// Los tres siguientes son `created_at DESC` en la BD (la migración OrderingTriggers los recrea así).
@Index('ix_customer_order_customer', ['customerId', 'createdAt'])
@Index('ix_customer_order_restaurant', ['restaurantId', 'status', 'createdAt'])
@Index('ix_customer_order_status', ['status', 'createdAt'])
@Index('ix_customer_order_food_promo', ['foodPlatformPromotionId'], {
  where: 'food_platform_promotion_id IS NOT NULL',
})
@Index('ix_customer_order_delivery_promo', ['deliveryPlatformPromotionId'], {
  where: 'delivery_platform_promotion_id IS NOT NULL',
})
// Cola FIFO del restaurante: solo pedidos activos.
@Index('ix_customer_order_restaurant_queue', ['restaurantId', 'createdAt'], {
  where: `status IN ('PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY')`,
})
export class CustomerOrder {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'customer_order_pkey' })
  id: string

  /** `COR-<n>` con la secuencia `order_number_seq` (desde 1050, como el frontend). */
  @Column({
    type: 'varchar',
    length: 20,
    // Escrito como TypeORM lee el DEFAULT de PostgreSQL, para que la comparación de deriva coincida.
    default: () => "('COR-'|| nextval('order_number_seq'))",
  })
  orderNumber: string

  @Column({ type: 'uuid' })
  checkoutId: string

  @Column({ type: 'uuid' })
  customerId: string

  // FK compuesta: el pedido pertenece al mismo cliente que hizo el checkout.
  @ManyToOne(() => Checkout, (checkout) => checkout.orders)
  @JoinColumn([
    {
      name: 'checkout_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'fk_customer_order_checkout',
    },
    {
      name: 'customer_id',
      referencedColumnName: 'userId',
      foreignKeyConstraintName: 'fk_customer_order_checkout',
    },
  ])
  checkout?: Relation<Checkout>

  @Column({ type: 'uuid' })
  restaurantId: string

  @ManyToOne(() => Restaurant)
  @JoinColumn({
    name: 'restaurant_id',
    foreignKeyConstraintName: 'customer_order_restaurant_id_fkey',
  })
  restaurant?: Restaurant

  @Column({ type: 'varchar', length: 15, default: 'PENDING' })
  status: OrderStatus

  /** El mayor `prep_minutes` de los productos del pedido. */
  @Column({ type: 'smallint' })
  prepEstimateMinutes: number

  @Column(money)
  foodSubtotal: bigint

  @Column(money)
  deliveryFee: bigint

  /** Copia de `restaurant.service_commission_pct`. */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  foodCommissionPct: string

  /**
   * Copia de la comisión del domiciliario; sin domiciliario (hasta la Fase 6), la regla por
   * defecto de la ciudad. Se recalcula al asignar o reasignar.
   */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  deliveryCommissionPct: string

  @Column({ type: 'uuid', nullable: true })
  foodPlatformPromotionId: string | null

  @ManyToOne(() => PlatformPromotion)
  @JoinColumn({
    name: 'food_platform_promotion_id',
    foreignKeyConstraintName: 'customer_order_food_platform_promotion_id_fkey',
  })
  foodPlatformPromotion?: PlatformPromotion | null

  @Column({ ...money, default: 0 })
  foodDiscountAmount: bigint

  @Column({ type: 'uuid', nullable: true })
  deliveryPlatformPromotionId: string | null

  @ManyToOne(() => PlatformPromotion)
  @JoinColumn({
    name: 'delivery_platform_promotion_id',
    foreignKeyConstraintName: 'customer_order_delivery_platform_promotion_id_fkey',
  })
  deliveryPlatformPromotion?: PlatformPromotion | null

  @Column({ ...money, default: 0 })
  deliveryDiscountAmount: bigint

  @Column(
    generated('food_subtotal + delivery_fee - food_discount_amount - delivery_discount_amount'),
  )
  totalAmount: bigint

  @Column(generated(FOOD_COMMISSION))
  foodCommissionAmount: bigint

  @Column(generated(DELIVERY_COMMISSION))
  deliveryCommissionAmount: bigint

  @Column(generated(`food_subtotal - ${FOOD_COMMISSION}`))
  restaurantNetAmount: bigint

  @Column(generated(`delivery_fee - ${DELIVERY_COMMISSION}`))
  courierNetAmount: bigint

  /** Inventario devuelto (rechazo o cancelación): garantiza que se devuelve una sola vez. */
  @Column({ type: 'timestamptz', nullable: true })
  stockReleasedAt: Date | null

  /** Fase 8. */
  @Column({ type: 'timestamptz', nullable: true })
  financesPostedAt: Date | null

  /** Bloqueo optimista de las transiciones de estado. */
  @VersionColumn({ default: 1 })
  version: number

  @OneToMany(() => OrderItem, (item) => item.order)
  items?: Array<Relation<OrderItem>>

  /** Entrega (logística). Los pedidos creados antes de la Fase 6 no la tienen. */
  @OneToOne(() => Delivery, (delivery) => delivery.order)
  delivery?: Relation<Delivery> | null

  /** Estado de cobro por concepto (pagos). Los pedidos creados antes de la Fase 7 no lo tienen. */
  @OneToMany(() => OrderPayment, (payment) => payment.order)
  payments?: Array<Relation<OrderPayment>>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_customer_order_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
