import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { City } from '../../territory/entities/city.entity.js'

/**
 * Cocina que vende en una ciudad (schema.sql §3, `restaurant`).
 *
 * Los `numeric` (coordenadas y comisión) se manejan como texto: `pg` los entrega así y no se
 * hacen cálculos con ellos en esta fase.
 */
@Entity({ name: 'restaurant' })
@Unique('uq_restaurant_owner', ['ownerUserId']) // un usuario por restaurante (decisión 1)
@Unique('uq_restaurant_slug', ['slug'])
@Check('ck_restaurant_commission', 'service_commission_pct BETWEEN 0 AND 100')
@Check('ck_restaurant_owner_role', `owner_role = 'RESTAURANT'`)
@Check('ck_restaurant_slug', `slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`)
@Check('ck_restaurant_latitude', 'latitude  BETWEEN -90  AND 90')
@Check('ck_restaurant_longitude', 'longitude BETWEEN -180 AND 180')
@Check('ck_restaurant_notice', 'min_notice_minutes >= 0')
@Check('ck_restaurant_schedule_days', 'max_schedule_days BETWEEN 1 AND 30')
@Check('ck_restaurant_capacity', 'capacity_per_slot IS NULL OR capacity_per_slot > 0')
@Index('ix_restaurant_city_active', ['cityId'], { where: 'active' })
export class Restaurant {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'restaurant_pkey' })
  id: string

  @Column({ type: 'uuid' })
  ownerUserId: string

  @Column({ type: 'varchar', length: 20, default: 'RESTAURANT' })
  ownerRole: 'RESTAURANT'

  // FK compuesta por rol (ADR-16): el dueño debe tener el rol RESTAURANT.
  @ManyToOne(() => AppUser)
  @JoinColumn([
    {
      name: 'owner_user_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'fk_restaurant_owner',
    },
    {
      name: 'owner_role',
      referencedColumnName: 'role',
      foreignKeyConstraintName: 'fk_restaurant_owner',
    },
  ])
  owner?: AppUser

  @Column({ type: 'uuid' })
  cityId: string

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'restaurant_city_id_fkey' })
  city?: City

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 140 })
  slug: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  /** Ubicación pública aproximada. */
  @Column({ type: 'varchar', length: 120 })
  publicSector: string

  /** Privada: solo el restaurante, el domiciliario asignado y el admin. */
  @Column({ type: 'varchar', length: 200 })
  operationalAddress: string

  @Column({ type: 'numeric', precision: 9, scale: 6 })
  latitude: string

  @Column({ type: 'numeric', precision: 9, scale: 6 })
  longitude: string

  @Column({ type: 'varchar', length: 500, nullable: true })
  imageUrl: string | null

  /** false = suspendido por el admin. */
  @Column({ type: 'boolean', default: true })
  active: boolean

  @Column({ type: 'smallint', default: 30 })
  minNoticeMinutes: number

  @Column({ type: 'smallint', default: 7 })
  maxScheduleDays: number

  /** Se almacena; no se aplica (decisión 6A). */
  @Column({ type: 'smallint', nullable: true })
  capacityPerSlot: number | null

  /** Comisión de Corrientazo; se copia de la regla vigente al crear (ADR-14). */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  serviceCommissionPct: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_restaurant_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
