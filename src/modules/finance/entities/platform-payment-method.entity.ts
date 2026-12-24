import { Check, Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm'

export const PAYMENT_CHANNELS = ['CASH', 'GATEWAY', 'MANUAL_TRANSFER'] as const
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number]

/**
 * Medio de pago del checkout (schema.sql §6, `platform_payment_method`). Hoy solo WOMPI
 * (`ReferencePlatformPaymentMethods`); efectivo y transferencia quedan en el catálogo.
 */
@Entity({ name: 'platform_payment_method' })
@Check('ck_platform_payment_method_channel', `channel IN ('CASH', 'GATEWAY', 'MANUAL_TRANSFER')`)
export class PlatformPaymentMethod {
  @PrimaryColumn({
    type: 'varchar',
    length: 20,
    primaryKeyConstraintName: 'platform_payment_method_pkey',
  })
  code: string

  @Column({ type: 'varchar', length: 60 })
  label: string

  /** CASH y MANUAL_TRANSFER requieren aprobación manual. */
  @Column({ type: 'varchar', length: 20 })
  channel: PaymentChannel

  @Column({ type: 'boolean', default: true })
  active: boolean

  @Column({ type: 'smallint', default: 0 })
  sortOrder: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_platform_payment_method_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
