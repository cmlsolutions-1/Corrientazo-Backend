import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { City } from '../../territory/entities/city.entity.js'

/**
 * Comisiones por defecto (schema.sql §6, `commission_rule`; `config.foodCommissionPct` y
 * `config.deliveryCommissionPct` del frontend). Versionada y de solo inserción (trigger
 * `trg_commission_rule_immutable`): `cityId` NULL = regla global; con valor, sustituye la global.
 */
@Entity({ name: 'commission_rule' })
@Check('ck_commission_rule_food', 'food_commission_pct     BETWEEN 0 AND 100')
@Check('ck_commission_rule_delivery', 'delivery_commission_pct BETWEEN 0 AND 100')
// En la BD es UNIQUE NULLS NOT DISTINCT, que TypeORM no sabe declarar: la migración
// OrderingTriggers lo recrea así. Se declara aquí para que la comparación de deriva lo reconozca.
@Unique('uq_commission_rule', ['cityId', 'effectiveFrom'])
export class CommissionRule {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'commission_rule_pkey' })
  id: string

  @Column({ type: 'uuid', nullable: true })
  cityId: string | null

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'commission_rule_city_id_fkey' })
  city?: City | null

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  foodCommissionPct: string

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  deliveryCommissionPct: string

  @Column({ type: 'timestamptz', default: () => 'now()' })
  effectiveFrom: Date

  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'created_by_user_id',
    foreignKeyConstraintName: 'commission_rule_created_by_user_id_fkey',
  })
  createdBy?: AppUser | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
