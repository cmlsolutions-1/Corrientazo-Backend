import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'

/** Empresa de domiciliarios (schema.sql §8, `courier_company`). */
@Entity({ name: 'courier_company' })
@Unique('uq_courier_company_name', ['name'])
@Index('uq_courier_company_tax_id', ['taxId'], { unique: true, where: 'tax_id IS NOT NULL' })
export class CourierCompany {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'courier_company_pkey' })
  id: string

  @Column({ type: 'varchar', length: 120 })
  name: string

  /** NIT. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  taxId: string | null

  @Column({ type: 'varchar', length: 20, nullable: true })
  phone: string | null

  @Column({ type: 'boolean', default: true })
  active: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_courier_company_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
