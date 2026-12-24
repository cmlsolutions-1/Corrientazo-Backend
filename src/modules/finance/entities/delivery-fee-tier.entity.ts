import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { City } from '../../territory/entities/city.entity.js'

/**
 * Tramo de la tarifa de domicilio (schema.sql §6, `delivery_fee_tier`; `config.rates` del
 * frontend). `cityId` NULL = tabla global; si una ciudad tiene tramos propios, se usan solo esos.
 */
@Entity({ name: 'delivery_fee_tier' })
@Check('ck_delivery_fee_tier_km', 'max_km > 0')
@Check('ck_delivery_fee_tier_fee', 'fee >= 0')
// En la BD es UNIQUE NULLS NOT DISTINCT (una sola tabla global por max_km), que TypeORM no sabe
// declarar: la migración DeliveryFeeTiers lo recrea así. Se declara aquí para que la comparación
// de deriva (por nombre) lo reconozca.
@Unique('uq_delivery_fee_tier', ['cityId', 'maxKm'])
export class DeliveryFeeTier {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'delivery_fee_tier_pkey' })
  id: string

  @Column({ type: 'uuid', nullable: true })
  cityId: string | null

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'delivery_fee_tier_city_id_fkey' })
  city?: City | null

  /** Distancia máxima del tramo (incluida), en km. */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  maxKm: string

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  fee: bigint

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_delivery_fee_tier_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
