import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm'
import { AppUser } from './app-user.entity.js'

/**
 * Enlace de un solo uso para fijar la contraseña: recuperación e invitación de proveedores
 * (schema.sql §2). Solo se guarda el SHA-256 del token.
 */
@Entity({ name: 'password_reset_token' })
@Unique('uq_password_reset_token_hash', ['tokenHash'])
@Index('ix_password_reset_token_user', ['userId'], { where: 'used_at IS NULL' })
export class PasswordResetToken {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'password_reset_token_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @ManyToOne(() => AppUser, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'password_reset_token_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'char', length: 64 })
  tokenHash: string

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
