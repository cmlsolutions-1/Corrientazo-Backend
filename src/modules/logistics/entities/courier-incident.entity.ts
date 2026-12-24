import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { Courier } from './courier.entity.js'

export const INCIDENT_TYPES = [
  'VEHICLE_BREAKDOWN',
  'ACCIDENT',
  'HEALTH',
  'PERSONAL_EMERGENCY',
  'APP_PROBLEM',
  'OTHER',
] as const
export type IncidentType = (typeof INCIDENT_TYPES)[number]

/** Las opciones del formulario "Reportar novedad" del frontend. */
export const INCIDENT_TYPE_LABEL: Record<IncidentType, string> = {
  VEHICLE_BREAKDOWN: 'Avería del vehículo',
  ACCIDENT: 'Accidente',
  HEALTH: 'Situación de salud',
  PERSONAL_EMERGENCY: 'Calamidad personal',
  APP_PROBLEM: 'Problema con la aplicación',
  OTHER: 'Otro',
}

/**
 * Novedad del domiciliario (schema.sql §8, `courier_incident`). Máximo una abierta
 * (`uq_courier_incident_open`); al reportarla, `trg_courier_incident_goes_offline` lo desconecta.
 */
@Entity({ name: 'courier_incident' })
@Check(
  'ck_courier_incident_type',
  `incident_type IN (
    'VEHICLE_BREAKDOWN', 'ACCIDENT', 'HEALTH', 'PERSONAL_EMERGENCY', 'APP_PROBLEM', 'OTHER')`,
)
@Check('ck_courier_incident_note', 'char_length(btrim(note)) >= 5')
@Check('ck_courier_incident_resolved', '(resolved_at IS NULL) = (resolved_by_user_id IS NULL)')
@Check('ck_courier_incident_dates', 'resolved_at IS NULL OR resolved_at >= reported_at')
@Index('uq_courier_incident_open', ['courierId'], { unique: true, where: 'resolved_at IS NULL' })
// `reported_at DESC` en la BD (la migración LogisticsTriggers lo recrea así).
@Index('ix_courier_incident_courier', ['courierId', 'reportedAt'])
export class CourierIncident {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'courier_incident_pkey' })
  id: string

  @Column({ type: 'uuid' })
  courierId: string

  @ManyToOne(() => Courier)
  @JoinColumn({ name: 'courier_id', foreignKeyConstraintName: 'courier_incident_courier_id_fkey' })
  courier?: Courier

  @Column({ type: 'varchar', length: 20 })
  incidentType: IncidentType

  @Column({ type: 'varchar', length: 1000 })
  note: string

  @Column({ type: 'timestamptz', default: () => 'now()' })
  reportedAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  resolvedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'resolved_by_user_id',
    foreignKeyConstraintName: 'courier_incident_resolved_by_user_id_fkey',
  })
  resolvedBy?: AppUser | null
}
