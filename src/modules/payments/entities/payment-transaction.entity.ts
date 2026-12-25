import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { Checkout } from '../../ordering/entities/checkout.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import type { GatewayPayload } from '../gateway/wompi-signatures.js'

export const TRANSACTION_TYPES = ['CHARGE', 'REFUND'] as const
export type TransactionType = (typeof TRANSACTION_TYPES)[number]

export const TRANSACTION_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'VOIDED', 'ERROR'] as const
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number]

/**
 * Interacción con la pasarela (schema.sql §9, decisión 8): el cobro único de la compra (CHARGE,
 * `order_id` NULL) o el reembolso de un pedido (REFUND, con `order_id`).
 *
 * - La referencia del comercio que se envía a Wompi es el `id` de la fila (no hay columna aparte).
 * - `gateway_reference` es el id de la transacción en la pasarela (webhook) o la referencia que el
 *   admin corroboró en el dashboard (recaudo manual, `confirmed_*`).
 * - `saved_payment_method_id` (billetera) queda fuera hasta resolver D-11: la tabla
 *   `saved_payment_method` no existe.
 */
@Entity({ name: 'payment_transaction' })
@Unique('uq_payment_transaction_idempotency', ['idempotencyKey'])
@Check('ck_payment_transaction_type', `transaction_type IN ('CHARGE', 'REFUND')`)
@Check(
  'ck_payment_transaction_status',
  `status IN ('PENDING', 'APPROVED', 'DECLINED', 'VOIDED', 'ERROR')`,
)
@Check('ck_payment_transaction_amount', 'amount > 0')
@Check('ck_payment_transaction_currency', `currency ~ '^[A-Z]{3}$'`)
@Check(
  'ck_payment_transaction_confirmed',
  'confirmed_by_user_id IS NULL OR confirmed_at IS NOT NULL',
)
@Index('uq_payment_transaction_gateway_ref', ['gateway', 'gatewayReference'], {
  unique: true,
  where: 'gateway_reference IS NOT NULL',
})
@Index('ix_payment_transaction_checkout', ['checkoutId'])
@Index('ix_payment_transaction_order', ['orderId'], { where: 'order_id IS NOT NULL' })
@Index('ix_payment_transaction_pending', ['createdAt'], { where: `status = 'PENDING'` })
export class PaymentTransaction {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'payment_transaction_pkey' })
  id: string

  @Column({ type: 'uuid' })
  checkoutId: string

  @ManyToOne(() => Checkout)
  @JoinColumn({
    name: 'checkout_id',
    foreignKeyConstraintName: 'payment_transaction_checkout_id_fkey',
  })
  checkout?: Relation<Checkout>

  /** Solo en reembolsos: el pedido reembolsado. */
  @Column({ type: 'uuid', nullable: true })
  orderId: string | null

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'payment_transaction_order_id_fkey' })
  order?: Relation<CustomerOrder> | null

  @Column({ type: 'varchar', length: 10 })
  transactionType: TransactionType

  @Column({ type: 'varchar', length: 30 })
  gateway: string

  @Column({ type: 'varchar', length: 120, nullable: true })
  gatewayReference: string | null

  @Column({ type: 'uuid' })
  idempotencyKey: string

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  amount: bigint

  @Column({ type: 'char', length: 3, default: 'COP' })
  currency: string

  @Column({ type: 'varchar', length: 10, default: 'PENDING' })
  status: TransactionStatus

  @Column({ type: 'varchar', length: 300, nullable: true })
  statusDetail: string | null

  /** Último evento de la pasarela, reducido a campos sin datos de tarjeta ni del pagador. */
  @Column({ type: 'jsonb', nullable: true })
  gatewayPayload: GatewayPayload | null

  /** Admin que corroboró el recaudo (o ejecutó el reembolso); NULL = webhook. */
  @Column({ type: 'uuid', nullable: true })
  confirmedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'confirmed_by_user_id',
    foreignKeyConstraintName: 'payment_transaction_confirmed_by_user_id_fkey',
  })
  confirmedBy?: AppUser | null

  @Column({ type: 'timestamptz', nullable: true })
  confirmedAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_payment_transaction_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
