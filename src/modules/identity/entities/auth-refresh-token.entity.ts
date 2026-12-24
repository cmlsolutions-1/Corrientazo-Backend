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

/** Sesión renovable: solo se guarda el SHA-256 del refresh token (schema.sql §2). */
@Entity({ name: 'auth_refresh_token' })
@Unique('uq_auth_refresh_token_hash', ['tokenHash'])
@Index('ix_auth_refresh_token_user', ['userId'], { where: 'revoked_at IS NULL' })
export class AuthRefreshToken {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'auth_refresh_token_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @ManyToOne(() => AppUser, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'auth_refresh_token_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'char', length: 64 })
  tokenHash: string

  @Column({ type: 'timestamptz' })
  expiresAt: Date

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null

  @Column({ type: 'varchar', length: 300, nullable: true })
  userAgent: string | null

  @Column({ type: 'inet', nullable: true })
  ipAddress: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
