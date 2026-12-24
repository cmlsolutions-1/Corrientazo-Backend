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
import { AppUser } from './app-user.entity.js'

export type IdentityProvider = 'GOOGLE'

/** Vínculo con un proveedor OAuth (schema.sql §2, `user_identity`). */
@Entity({ name: 'user_identity' })
@Check('ck_user_identity_provider', `provider IN ('GOOGLE')`)
@Unique('uq_user_identity_subject', ['provider', 'providerSubject'])
@Unique('uq_user_identity_user', ['userId', 'provider'])
export class UserIdentity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'user_identity_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  // Nombre de FK igual al que PostgreSQL asigna a la FK en línea de schema.sql.
  @ManyToOne(() => AppUser, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'user_identity_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'varchar', length: 20 })
  provider: IdentityProvider

  @Column({ type: 'varchar', length: 255 })
  providerSubject: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
