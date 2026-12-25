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
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { PayoutAccount } from './payout-account.entity.js'

export const BENEFICIARY_TYPES = ['RESTAURANT', 'COURIER'] as const
export type BeneficiaryType = (typeof BENEFICIARY_TYPES)[number]

/**
 * Liquidación de un pedido a un proveedor (schema.sql §9, ADR-23; `restaurantPayout` y
 * `courierPayout` del frontend). Primero se autoriza (copia de la cuenta, el monto y la comisión)
 * y después se registra la referencia del pago que el admin hizo en Wompi.
 */
@Entity({ name: 'provider_payout' })
@Unique('uq_provider_payout_order', ['orderId', 'beneficiaryType'])
@Check('ck_provider_payout_type', `beneficiary_type IN ('RESTAURANT', 'COURIER')`)
@Check('ck_provider_payout_amount', 'amount > 0 AND commission_amount >= 0')
@Check('ck_provider_payout_pct', 'commission_pct BETWEEN 0 AND 100')
@Check(
  'ck_provider_payout_paid',
  '(paid_at IS NULL) = (wompi_reference IS NULL) AND (paid_at IS NULL) = (paid_by_user_id IS NULL)',
)
@Check('ck_provider_payout_dates', 'paid_at IS NULL OR paid_at >= authorized_at')
// Índice de expresión (`lower(wompi_reference)`), que TypeORM no sabe declarar: lo crea la migración
// FinanceTriggers. `synchronize: false` evita que la comparación de deriva intente borrarlo.
@Index('uq_provider_payout_wompi_ref', { synchronize: false })
@Index('ix_provider_payout_account', ['payoutAccountId'])
@Index('ix_provider_payout_pending', ['authorizedAt'], { where: 'paid_at IS NULL' })
export class ProviderPayout {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'provider_payout_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'provider_payout_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'varchar', length: 10 })
  beneficiaryType: BeneficiaryType

  @Column({ type: 'uuid' })
  payoutAccountId: string

  @ManyToOne(() => PayoutAccount)
  @JoinColumn({
    name: 'payout_account_id',
    foreignKeyConstraintName: 'provider_payout_payout_account_id_fkey',
  })
  payoutAccount?: Relation<PayoutAccount>

  /** Copia al autorizar. */
  @Column({ type: 'varchar', length: 120 })
  beneficiaryLabel: string

  /** Copia al autorizar. */
  @Column({ type: 'varchar', length: 60 })
  destinationMasked: string

  /** Neto del proveedor en el pedido. */
  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  amount: bigint

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  commissionPct: string

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  commissionAmount: bigint

  @Column({ type: 'timestamptz', default: () => 'now()' })
  authorizedAt: Date

  @Column({ type: 'uuid' })
  authorizedByUserId: string

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'authorized_by_user_id',
    foreignKeyConstraintName: 'provider_payout_authorized_by_user_id_fkey',
  })
  authorizedBy?: Relation<AppUser>

  @Column({ type: 'varchar', length: 120, nullable: true })
  wompiReference: string | null

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  paidByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'paid_by_user_id',
    foreignKeyConstraintName: 'provider_payout_paid_by_user_id_fkey',
  })
  paidBy?: Relation<AppUser> | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_provider_payout_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
