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
} from 'typeorm'
import { PlatformPaymentMethod } from '../../finance/entities/platform-payment-method.entity.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder } from './customer-order.entity.js'

export const DELIVERY_MODES = ['ASAP', 'SCHEDULED'] as const
export type CheckoutDeliveryMode = (typeof DELIVERY_MODES)[number]

/**
 * Una confirmación del carrito (schema.sql §7, `checkout`): agrupa los pedidos (uno por
 * restaurante) y el cobro único (Fase 7). `idempotency_key` evita el doble envío.
 *
 * `saved_payment_method_id` (billetera) queda fuera hasta resolver D-11: la tabla
 * `saved_payment_method` aún no existe.
 */
@Entity({ name: 'checkout' })
@Unique('uq_checkout_id_user', ['id', 'userId']) // destino de la FK compuesta del pedido
@Unique('uq_checkout_idempotency', ['idempotencyKey'])
@Check('ck_checkout_delivery_mode', `delivery_mode IN ('ASAP', 'SCHEDULED')`)
@Check('ck_checkout_requested_for', `(delivery_mode = 'SCHEDULED') = (requested_for IS NOT NULL)`)
@Index('ix_checkout_user', ['userId', 'createdAt'])
export class Checkout {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'checkout_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @ManyToOne(() => AppUser)
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'checkout_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'varchar', length: 20 })
  paymentMethodCode: string

  @ManyToOne(() => PlatformPaymentMethod)
  @JoinColumn({
    name: 'payment_method_code',
    foreignKeyConstraintName: 'checkout_payment_method_code_fkey',
  })
  paymentMethod?: PlatformPaymentMethod

  @Column({ type: 'varchar', length: 10 })
  deliveryMode: CheckoutDeliveryMode

  /** Hora programada (todas las entregas); null con ASAP. */
  @Column({ type: 'timestamptz', nullable: true })
  requestedFor: Date | null

  @Column({ type: 'uuid' })
  idempotencyKey: string

  @OneToMany(() => CustomerOrder, (order) => order.checkout)
  orders?: Array<Relation<CustomerOrder>>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
