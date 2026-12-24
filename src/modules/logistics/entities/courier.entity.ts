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
import { CourierCompany } from './courier-company.entity.js'

export const VEHICLE_TYPES = ['MOTORCYCLE', 'BICYCLE', 'CAR'] as const
export type VehicleType = (typeof VEHICLE_TYPES)[number]

/**
 * Domiciliario (schema.sql §8, `courier`). Guarda solo la última posición compartida, sin
 * historial (ADR-25). `trg_courier_availability_guard` impide ponerse disponible con una novedad
 * abierta.
 */
@Entity({ name: 'courier' })
@Unique('uq_courier_user', ['userId'])
@Check('ck_courier_commission', 'service_commission_pct BETWEEN 0 AND 100')
@Check(
  'ck_courier_location_fields',
  `(current_latitude IS NULL) = (location_updated_at IS NULL)
    AND (location_accuracy_m IS NULL OR (current_latitude IS NOT NULL AND location_accuracy_m >= 0))`,
)
@Check('ck_courier_user_role', `user_role = 'COURIER'`)
@Check(
  'ck_courier_vehicle',
  `vehicle_type IS NULL OR vehicle_type IN ('MOTORCYCLE', 'BICYCLE', 'CAR')`,
)
@Check('ck_courier_location', '(current_latitude IS NULL) = (current_longitude IS NULL)')
@Index('ix_courier_dispatch', ['cityId'], { where: 'available' })
@Index('ix_courier_company', ['companyId'], { where: 'company_id IS NOT NULL' })
export class Courier {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'courier_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @Column({ type: 'varchar', length: 20, default: 'COURIER' })
  userRole: 'COURIER'

  // FK compuesta por rol (ADR-16): el usuario debe tener el rol COURIER.
  @ManyToOne(() => AppUser)
  @JoinColumn([
    { name: 'user_id', referencedColumnName: 'id', foreignKeyConstraintName: 'fk_courier_user' },
    {
      name: 'user_role',
      referencedColumnName: 'role',
      foreignKeyConstraintName: 'fk_courier_user',
    },
  ])
  user?: AppUser

  /** NULL = independiente. */
  @Column({ type: 'uuid', nullable: true })
  companyId: string | null

  @ManyToOne(() => CourierCompany)
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'courier_company_id_fkey' })
  company?: CourierCompany | null

  @Column({ type: 'uuid' })
  cityId: string

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'courier_city_id_fkey' })
  city?: City

  @Column({ type: 'varchar', length: 20 })
  phone: string

  @Column({ type: 'varchar', length: 15, nullable: true })
  vehicleType: VehicleType | null

  @Column({ type: 'varchar', length: 10, nullable: true })
  vehiclePlate: string | null

  @Column({ type: 'boolean', default: false })
  available: boolean

  /** Comisión de Corrientazo sobre el domicilio; se copia de la regla vigente al crear. */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  serviceCommissionPct: string

  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  currentLatitude: string | null

  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  currentLongitude: string | null

  @Column({ type: 'numeric', precision: 7, scale: 1, nullable: true })
  locationAccuracyM: string | null

  @Column({ type: 'timestamptz', nullable: true })
  locationUpdatedAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_courier_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
