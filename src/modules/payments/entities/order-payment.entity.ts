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
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'

export const PAYMENT_CONCEPTS = ['FOOD', 'DELIVERY'] as const
export type PaymentConcept = (typeof PAYMENT_CONCEPTS)[number]

export const ORDER_PAYMENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'REFUNDED'] as const
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number]

/**
 * Estado de cobro de un concepto (comida o domicilio) de un pedido (schema.sql §9, ADR-10). Dos
 * filas por pedido. El monto no se guarda: se deriva del pedido (`conceptAmount`).
 */
@Entity({ name: 'order_payment' })
@Unique('uq_order_payment', ['orderId', 'concept'])
@Check('ck_order_payment_concept', `concept IN ('FOOD', 'DELIVERY')`)
@Check('ck_order_payment_status', `status IN ('PENDING', 'APPROVED', 'REJECTED', 'REFUNDED')`)
@Index('ix_order_payment_pending', ['createdAt'], { where: `status = 'PENDING'` })
export class OrderPayment {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'order_payment_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder, (order) => order.payments)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_payment_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'varchar', length: 10 })
  concept: PaymentConcept

  @Column({ type: 'varchar', length: 10, default: 'PENDING' })
  status: OrderPaymentStatus

  @Column({ type: 'timestamptz', nullable: true })
  statusChangedAt: Date | null

  /** Admin que cambió el estado; NULL = pasarela o sistema. */
  @Column({ type: 'uuid', nullable: true })
  statusChangedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'status_changed_by_user_id',
    foreignKeyConstraintName: 'order_payment_status_changed_by_user_id_fkey',
  })
  statusChangedBy?: AppUser | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_order_payment_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
