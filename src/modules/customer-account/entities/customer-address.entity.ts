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
import { City } from '../../territory/entities/city.entity.js'
import { HOUSING_CHECK, type HousingType } from '../housing.js'

/**
 * Dirección guardada de un cliente (schema.sql §5, `customer_address`). Se borra físicamente:
 * el pedido guarda su propia copia (ADR-19).
 */
@Entity({ name: 'customer_address' })
@Check('ck_customer_address_coords', '(latitude IS NULL) = (longitude IS NULL)')
@Check(
  'ck_customer_address_text',
  `char_length(btrim(label)) > 0
     AND char_length(btrim(sector)) > 0
     AND char_length(btrim(address_line)) > 0`,
)
@Check('ck_customer_address_housing_type', HOUSING_CHECK)
@Index('ix_customer_address_user', ['userId'])
@Index('ix_customer_address_city', ['cityId'])
// Máximo una dirección principal por cliente.
@Index('uq_customer_address_default', ['userId'], { unique: true, where: 'is_default' })
export class CustomerAddress {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'customer_address_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @ManyToOne(() => AppUser, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'customer_address_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'uuid' })
  cityId: string

  @ManyToOne(() => City)
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'customer_address_city_id_fkey' })
  city?: City

  @Column({ type: 'varchar', length: 60 })
  label: string

  @Column({ type: 'varchar', length: 120 })
  sector: string

  @Column({ type: 'varchar', length: 200 })
  addressLine: string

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

  @Column({ type: 'boolean', default: false })
  isDefault: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_customer_address_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
