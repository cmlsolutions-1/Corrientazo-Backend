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
import { AppUser } from '../../identity/entities/app-user.entity.js'

export const PLATFORM_PROMOTION_KINDS = ['FOOD', 'DELIVERY'] as const
export type PlatformPromotionKind = (typeof PLATFORM_PROMOTION_KINDS)[number]

/**
 * Descuento financiado por Corrientazo con su comisión (schema.sql §6, `platform_promotion`;
 * `platformPromotions` del frontend). No cambia el neto de los proveedores (ADR-24). La
 * administración llega en la Fase 8.
 */
@Entity({ name: 'platform_promotion' })
@Check('ck_platform_promotion_kind', `kind IN ('FOOD', 'DELIVERY')`)
@Check('ck_platform_promotion_name', 'char_length(btrim(name)) >= 3')
@Check('ck_platform_promotion_percent', 'percent > 0 AND percent <= 100')
@Check('ck_platform_promotion_dates', 'starts_on <= ends_on')
@Index('ix_platform_promotion_current', ['kind', 'startsOn', 'endsOn'], { where: 'active' })
export class PlatformPromotion {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'platform_promotion_pkey' })
  id: string

  @Column({ type: 'varchar', length: 80 })
  name: string

  @Column({ type: 'varchar', length: 10 })
  kind: PlatformPromotionKind

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  percent: string

  @Column({ type: 'boolean', default: true })
  active: boolean

  /** `YYYY-MM-DD`, inclusiva. */
  @Column({ type: 'date' })
  startsOn: string

  @Column({ type: 'date' })
  endsOn: string

  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'created_by_user_id',
    foreignKeyConstraintName: 'platform_promotion_created_by_user_id_fkey',
  })
  createdBy?: AppUser | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_platform_promotion_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
