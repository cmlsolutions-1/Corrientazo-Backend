import { Injectable, Logger } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import { AuthErrors } from '../../../common/auth/auth.errors.js'
import { emailTaken, isUniqueViolation } from '../auth/auth.service.js'
import { PasswordHasher } from '../auth/password-hasher.js'
import { PasswordResetService } from '../auth/password-reset.service.js'
import type { InviteProviderDto, UpdateMeDto } from '../dto/auth.dto.js'
import { UserResponseDto } from '../dto/user-response.dto.js'
import { AppUser } from '../entities/app-user.entity.js'

/** Mensaje de customer-profile.tsx al cambiar el correo por uno ajeno. */
export const EMAIL_BELONGS_TO_OTHER = 'Este correo ya pertenece a otra cuenta.'

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name)

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hasher: PasswordHasher,
    private readonly passwordReset: PasswordResetService,
  ) {}

  async getMe(userId: string): Promise<UserResponseDto> {
    const user = await this.dataSource.manager.findOneBy(AppUser, { id: userId })
    if (!user) throw AuthErrors.unauthenticated()
    return UserResponseDto.from(user)
  }

  /** Nombre y correo propios; la unicidad del correo la garantiza `uq_app_user_email`. */
  async updateMe(userId: string, dto: UpdateMeDto): Promise<UserResponseDto> {
    const changes: Partial<AppUser> = {}
    if (dto.fullName !== undefined) changes.fullName = dto.fullName
    if (dto.email !== undefined) changes.email = dto.email
    if (Object.keys(changes).length) {
      try {
        await this.dataSource.manager.update(AppUser, { id: userId }, changes)
      } catch (error) {
        if (isUniqueViolation(error, 'uq_app_user_email')) throw emailTaken(EMAIL_BELONGS_TO_OTHER)
        throw error
      }
    }
    return this.getMe(userId)
  }

  /**
   * Alta de un proveedor (RESTAURANT o COURIER) por el superadministrador: la cuenta nace con una
   * contraseña inutilizable y se envía un enlace de un solo uso para fijarla. El perfil de
   * restaurante se crea aparte; el de domiciliario, con `onCreated` en la misma transacción
   * (alta de domiciliarios de la Fase 6).
   */
  async inviteProvider(
    dto: InviteProviderDto,
    onCreated?: (manager: EntityManager, user: AppUser) => Promise<void>,
  ): Promise<UserResponseDto> {
    const passwordHash = await this.hasher.unusableHash()
    let sendInvitation: () => Promise<void>
    let user: AppUser
    try {
      ;({ user, sendInvitation } = await this.dataSource.transaction(async (manager) => {
        const { identifiers } = await manager.insert(AppUser, {
          email: dto.email,
          fullName: dto.fullName,
          role: dto.role,
          passwordHash,
        })
        const created = await manager.findOneByOrFail(AppUser, { id: identifiers[0].id as string })
        await onCreated?.(manager, created)
        return {
          user: created,
          sendInvitation: await this.passwordReset.createInvitation(manager, created, dto.role),
        }
      }))
    } catch (error) {
      if (isUniqueViolation(error, 'uq_app_user_email')) throw emailTaken()
      throw error
    }
    try {
      await sendInvitation()
    } catch (error) {
      this.logger.error({ err: error, userId: user.id }, 'No se pudo enviar la invitación')
    }
    return UserResponseDto.from(user)
  }
}
