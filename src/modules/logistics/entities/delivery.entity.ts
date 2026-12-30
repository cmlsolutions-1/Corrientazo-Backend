import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { City } from '../../territory/entities/city.entity.js'
import { HOUSING_CHECK, type HousingType } from '../../customer-account/housing.js'
import { Courier } from './courier.entity.js'

export const ASSIGNMENT_STATUSES = ['UNASSIGNED', 'ASSIGNED', 'ACCEPTED'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]

export const FAILURE_REASONS = ['NO_RESPONSE', 'REFUSED', 'WRONG_ADDRESS', 'UNREACHABLE'] as const
export type FailureReason = (typeof FAILURE_REASONS)[number]

/** Los motivos del formulario "Entrega no completada" del frontend. */
export const FAILURE_REASON_LABEL: Record<FailureReason, string> = {
  NO_RESPONSE: 'El cliente no responde ni atiende la entrega',
  REFUSED: 'El cliente rechazó recibir el pedido',
  WRONG_ADDRESS: 'La dirección suministrada es incorrecta',
  UNREACHABLE: 'No fue posible contactar al cliente',
}

const QR = `'^[0-9a-f]{40}$'`

/**
 * Entrega de un pedido (schema.sql §8, `delivery`), 1:1 con `customer_order`. Guarda el destino
 * copiado del checkout y la verificación por QR (ADR-22): el restaurante muestra
 * `pickup_qr_token` y el cliente `delivery_qr_token`; ninguno sale a otro rol.
 */
@Entity({ name: 'delivery' })
@Check('ck_delivery_housing_type', HOUSING_CHECK)
@Check(
  'ck_delivery_assignment_status',
  `assignment_status IN ('UNASSIGNED', 'ASSIGNED', 'ACCEPTED')`,
)
@Check('ck_delivery_assignment', `(assignment_status = 'UNASSIGNED') = (courier_id IS NULL)`)
@Check('ck_delivery_accepted', `assignment_status <> 'ACCEPTED' OR accepted_at IS NOT NULL`)
@Check(
  'ck_delivery_qr_format',
  `pickup_qr_token ~ ${QR}
    AND delivery_qr_token ~ ${QR}`,
)
@Check(
  'ck_delivery_pickup',
  `picked_up_at IS NULL
    OR (assignment_status = 'ACCEPTED' AND pickup_qr_token IS NOT NULL
        AND delivery_qr_token IS NOT NULL)`,
)
@Check('ck_delivery_delivered', 'delivered_at IS NULL OR picked_up_at IS NOT NULL')
@Check('ck_delivery_reviewed', 'reviewed_at IS NULL OR delivered_at IS NOT NULL')
@Check('ck_delivery_reviewer', '(reviewed_at IS NULL) = (reviewed_by_user_id IS NULL)')
@Check('ck_delivery_coords', '(latitude IS NULL) = (longitude IS NULL)')
@Check('ck_delivery_distance', 'distance_km >= 0')
@Check(
  'ck_delivery_failure_reason',
  `failure_reason IS NULL OR failure_reason IN (
    'NO_RESPONSE', 'REFUSED', 'WRONG_ADDRESS', 'UNREACHABLE')`,
)
@Check('ck_delivery_failure', '(failure_reason IS NULL) = (failed_at IS NULL)')
@Check('ck_delivery_failure_resolved', 'failure_resolved_at IS NULL OR failed_at IS NOT NULL')
@Check(
  'ck_delivery_failure_resolver',
  '(failure_resolved_at IS NULL) = (failure_resolved_by_user_id IS NULL)',
)
@Index('ix_delivery_courier', ['courierId', 'assignmentStatus'], {
  where: 'courier_id IS NOT NULL',
})
@Index('ix_delivery_open_failures', ['failedAt'], {
  where: 'failed_at IS NOT NULL AND failure_resolved_at IS NULL',
})
export class Delivery {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'delivery_pkey' })
  orderId: string

  @OneToOne(() => CustomerOrder, (order) => order.delivery)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'delivery_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'uuid', nullable: true })
  courierId: string | null

  @ManyToOne(() => Courier)
  @JoinColumn({ name: 'courier_id', foreignKeyConstraintName: 'delivery_courier_id_fkey' })
  courier?: Relation<Courier> | null

  @Column({ type: 'varchar', length: 12, default: 'UNASSIGNED' })
  assignmentStatus: AssignmentStatus

  @Column({ type: 'timestamptz', nullable: true })
  assignedAt: Date | null

  @Column({ type: 'timestamptz', nullable: true })
  acceptedAt: Date | null

  /** Se genera al pasar a READY. Solo lo ve el restaurante, mientras no se haya recogido. */
  @Column({ type: 'char', length: 40, nullable: true })
  pickupQrToken: string | null

  /** Se genera al recoger. Solo lo ve el cliente, mientras el pedido va EN_CAMINO. */
  @Column({ type: 'char', length: 40, nullable: true })
  deliveryQrToken: string | null

  @Column({ type: 'timestamptz', nullable: true })
  pickedUpAt: Date | null

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt: Date | null

  /** Corroboración de una entrega verificada (liquidaciones, Fase 8). */
  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  reviewedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'reviewed_by_user_id',
    foreignKeyConstraintName: 'delivery_reviewed_by_user_id_fkey',
  })
  reviewedBy?: AppUser | null

  @Column({ type: 'uuid' })
  cityId: string

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'delivery_city_id_fkey' })
  city?: City

  @Column({ type: 'varchar', length: 60 })
  addressLabel: string

  @Column({ type: 'varchar', length: 200 })
  addressLine: string

  @Column({ type: 'varchar', length: 120 })
  sector: string

  @Column({ type: 'varchar', length: 300, default: '' })
  reference: string

  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  latitude: string | null

  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true })
  longitude: string | null

  /** Detalle de vivienda (opcional): tipo, conjunto, torre, apartamento y portería. */
  @Column({ type: 'varchar', length: 12, nullable: true })
  housingType: HousingType | null

  @Column({ type: 'varchar', length: 120, nullable: true })
  complexName: string | null

  @Column({ type: 'varchar', length: 30, nullable: true })
  tower: string | null

  @Column({ type: 'varchar', length: 30, nullable: true })
  apartment: string | null

  @Column({ type: 'varchar', length: 300, nullable: true })
  gateInstructions: string | null

  @Column({ type: 'numeric', precision: 6, scale: 2 })
  distanceKm: string

  @Column({ type: 'varchar', length: 20, nullable: true })
  failureReason: FailureReason | null

  @Column({ type: 'timestamptz', nullable: true })
  failedAt: Date | null

  @Column({ type: 'varchar', length: 1000, nullable: true })
  failureResolutionNote: string | null

  @Column({ type: 'timestamptz', nullable: true })
  failureResolvedAt: Date | null

  @Column({ type: 'uuid', nullable: true })
  failureResolvedByUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'failure_resolved_by_user_id',
    foreignKeyConstraintName: 'delivery_failure_resolved_by_user_id_fkey',
  })
  failureResolvedBy?: AppUser | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_delivery_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
