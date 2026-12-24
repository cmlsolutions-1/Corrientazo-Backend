import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'

/** Ciudad donde opera la plataforma (schema.sql §1, `city`; ADR-15). */
@Entity({ name: 'city' })
@Unique('uq_city_name_department', ['name', 'department'])
export class City {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'city_pkey' })
  id: string

  @Column({ type: 'varchar', length: 80 })
  name: string

  @Column({ type: 'varchar', length: 80 })
  department: string

  @Column({ type: 'boolean', default: true })
  active: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_city_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
