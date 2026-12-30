import { CO_PHONE_PATTERN } from '../../../common/contact/phone.js'
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm'

export const USER_ROLES = ['CUSTOMER', 'RESTAURANT', 'COURIER', 'SUPERADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]

/** Cuenta de acceso con un único rol (schema.sql §2, `app_user`). */
@Entity({ name: 'app_user' })
@Unique('uq_app_user_email', ['email'])
// Destino de las FK compuestas por rol de fases futuras (restaurant, courier).
@Unique('uq_app_user_id_role', ['id', 'role'])
@Check('ck_app_user_role', `role IN ('CUSTOMER', 'RESTAURANT', 'COURIER', 'SUPERADMIN')`)
@Check('ck_app_user_full_name', 'char_length(btrim(full_name)) >= 3')
// Solo los clientes pueden existir sin contraseña (ingreso exclusivo con Google).
@Check('ck_app_user_phone', `phone IS NULL OR phone ~ '${CO_PHONE_PATTERN}'`)
@Check('ck_app_user_credentials', `password_hash IS NOT NULL OR role = 'CUSTOMER'`)
export class AppUser {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'app_user_pkey' })
  id: string

  @Column({ type: 'citext' })
  email: string

  /** Nunca se carga por defecto: se pide explícitamente solo para verificar credenciales. */
  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  passwordHash: string | null

  @Column({ type: 'varchar', length: 120 })
  fullName: string

  @Column({ type: 'varchar', length: 20 })
  role: UserRole

  @Column({ type: 'varchar', length: 500, nullable: true })
  avatarUrl: string | null

  /**
   * Teléfono de contacto (10 dígitos). Obligatorio para comprar: el domiciliario asignado lo ve
   * mientras lleva el pedido (Fase 11, bloque B). Puede faltar en cuentas creadas con Google.
   */
  @Column({ type: 'varchar', length: 10, nullable: true })
  phone: string | null

  @Column({ type: 'boolean', default: true })
  active: boolean

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_app_user_updated_at` para los UPDATE en SQL. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
