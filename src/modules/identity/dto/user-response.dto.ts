import { ApiProperty } from '@nestjs/swagger'
import { USER_ROLES, type AppUser, type UserRole } from '../entities/app-user.entity.js'

/** Proyección pública de un usuario: nunca incluye el hash de la contraseña. */
export class UserResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() email: string
  @ApiProperty() fullName: string
  @ApiProperty({ enum: USER_ROLES }) role: UserRole
  @ApiProperty({ type: String, nullable: true }) avatarUrl: string | null
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3001234567',
    description: 'Obligatorio para comprar (PHONE_REQUIRED si falta)',
  })
  phone: string | null
  @ApiProperty() active: boolean
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastLoginAt: string | null
  @ApiProperty({ format: 'date-time' }) createdAt: string

  static from(user: AppUser): UserResponseDto {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      avatarUrl: user.avatarUrl,
      phone: user.phone,
      active: user.active,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    }
  }
}

export class SessionResponseDto {
  @ApiProperty({ description: 'JWT de acceso (Bearer), de vida corta' })
  accessToken: string

  @ApiProperty({ description: 'Segundos de vida del access token', example: 900 })
  expiresIn: number

  @ApiProperty({ description: 'Token opaco para renovar la sesión; se rota en cada uso' })
  refreshToken: string

  @ApiProperty({ format: 'date-time' })
  refreshTokenExpiresAt: string

  @ApiProperty({ type: UserResponseDto })
  user: UserResponseDto
}

export class GoogleSessionResponseDto extends SessionResponseDto {
  @ApiProperty({ description: 'true si se creó una cuenta de cliente nueva' })
  created: boolean
}

export class MessageResponseDto {
  @ApiProperty() message: string
}

export class UserPageDto {
  @ApiProperty({ type: UserResponseDto, isArray: true }) items: UserResponseDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}
