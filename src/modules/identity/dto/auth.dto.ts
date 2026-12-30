import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator'
import {
  CO_PHONE_PATTERN,
  normalizeColombianPhone,
  PHONE_MESSAGE,
} from '../../../common/contact/phone.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { USER_ROLES, type UserRole } from '../entities/app-user.entity.js'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)
/** "" → null; si no, el teléfono normalizado a 10 dígitos. */
const phoneValue = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value
  return value.trim() === '' ? null : normalizeColombianPhone(value)
}
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value

/** Reglas del Login y del perfil del frontend: nombre ≥ 3, correo válido, clave ≥ 8. */
export const EMAIL_MESSAGE = 'Ingresa un correo válido.'
export const FULL_NAME_MESSAGE = 'Ingresa un nombre completo de al menos 3 caracteres.'
export const PASSWORD_MESSAGE = 'La contraseña debe tener al menos 8 caracteres.'

export class EmailField {
  @ApiProperty({ example: 'cliente@corrientazo.demo', maxLength: 254 })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: EMAIL_MESSAGE })
  @MaxLength(254, { message: EMAIL_MESSAGE })
  email: string
}

export class RegisterDto extends EmailField {
  @ApiProperty({ example: 'Camila Ramírez', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  fullName: string

  @ApiProperty({ example: 'Demo123!', minLength: 8, maxLength: 128 })
  @IsString({ message: PASSWORD_MESSAGE })
  @MinLength(8, { message: PASSWORD_MESSAGE })
  @MaxLength(128, { message: 'La contraseña no puede superar 128 caracteres.' })
  password: string
}

export class LoginDto extends EmailField {
  @ApiProperty({ example: 'Demo123!' })
  @IsString({ message: 'Ingresa tu contraseña.' })
  @IsNotEmpty({ message: 'Ingresa tu contraseña.' })
  @MaxLength(128, { message: 'Correo o contraseña incorrectos.' })
  password: string
}

export class GoogleLoginDto {
  @ApiProperty({ description: 'ID token (credential) de Google Identity Services' })
  @IsString({ message: 'Google no entregó una credencial válida.' })
  @IsNotEmpty({ message: 'Google no entregó una credencial válida.' })
  @MaxLength(4096, { message: 'Google no entregó una credencial válida.' })
  credential: string
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'Refresh token entregado en el último inicio o renovación' })
  @IsString({ message: 'Envía el refresh token.' })
  @IsNotEmpty({ message: 'Envía el refresh token.' })
  @MaxLength(200, { message: 'El refresh token no es válido.' })
  refreshToken: string
}

export class ForgotPasswordDto extends EmailField {}

export class ResetPasswordDto {
  @ApiProperty({ description: 'Token del enlace de recuperación o de invitación' })
  @IsString({ message: 'El enlace no es válido o ya expiró.' })
  @IsNotEmpty({ message: 'El enlace no es válido o ya expiró.' })
  @MaxLength(200, { message: 'El enlace no es válido o ya expiró.' })
  token: string

  @ApiProperty({ example: 'NuevaClave123', minLength: 8, maxLength: 128 })
  @IsString({ message: PASSWORD_MESSAGE })
  @MinLength(8, { message: PASSWORD_MESSAGE })
  @MaxLength(128, { message: 'La contraseña no puede superar 128 caracteres.' })
  password: string
}

export class UpdateMeDto {
  @ApiProperty({ required: false, example: 'Camila Ramírez' })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  fullName?: string

  @ApiProperty({ required: false, example: 'camila@example.com' })
  @IsOptional()
  @Transform(normalizeEmail)
  @IsEmail({}, { message: EMAIL_MESSAGE })
  @MaxLength(254, { message: EMAIL_MESSAGE })
  email?: string

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '3001234567',
    description:
      'Celular o fijo colombiano (10 dígitos; se aceptan +57, espacios y guiones). Obligatorio ' +
      'para comprar: se comparte con el domiciliario durante la entrega. null lo borra.',
  })
  @Transform(phoneValue)
  @ValidateIf((dto: UpdateMeDto) => dto.phone !== undefined && dto.phone !== null)
  @IsString({ message: PHONE_MESSAGE })
  @Matches(new RegExp(CO_PHONE_PATTERN), { message: PHONE_MESSAGE })
  phone?: string | null
}

export const INVITABLE_ROLES = ['RESTAURANT', 'COURIER'] as const satisfies readonly UserRole[]
export type InvitableRole = (typeof INVITABLE_ROLES)[number]
/** Roles con invitación por enlace: los proveedores y el superadministrador. */
export type InvitationRole = InvitableRole | 'SUPERADMIN'

export class InviteProviderDto extends EmailField {
  @ApiProperty({ example: 'Cocina de Doña María', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  fullName: string

  @ApiProperty({ enum: INVITABLE_ROLES })
  @IsIn(INVITABLE_ROLES, { message: 'El rol debe ser RESTAURANT o COURIER.' })
  role: InvitableRole
}

/** Alta de otro superadministrador: solo lo invita un superadministrador. */
export class InviteSuperadminDto extends EmailField {
  @ApiProperty({ example: 'Santiago Admin', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  fullName: string
}

export class UpdateUserStatusDto {
  @ApiProperty({ description: 'false = suspender: corta el acceso y cierra sus sesiones' })
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active: boolean
}

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value

export class AdminUsersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: USER_ROLES })
  @IsOptional()
  @IsIn(USER_ROLES, { message: `El rol debe ser uno de: ${USER_ROLES.join(', ')}.` })
  role?: UserRole

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'active debe ser true o false.' })
  active?: boolean

  @ApiPropertyOptional({ description: 'Busca en el nombre y el correo', maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'q debe ser texto.' })
  @MaxLength(120, { message: 'q admite máximo 120 caracteres.' })
  q?: string
}
