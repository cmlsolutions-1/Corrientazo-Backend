import { HttpStatus, Injectable, Logger } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import { AuthErrors } from '../../../common/auth/auth.errors.js'
import { emailTaken, isUniqueViolation } from '../auth/auth.service.js'
import { PasswordHasher } from '../auth/password-hasher.js'
import { PasswordResetService } from '../auth/password-reset.service.js'
import { SessionService } from '../auth/session.service.js'
import type {
  AdminUsersQueryDto,
  InvitationRole,
  InviteProviderDto,
  InviteSuperadminDto,
  UpdateMeDto,
} from '../dto/auth.dto.js'
import { UserResponseDto } from '../dto/user-response.dto.js'
import { AppUser } from '../entities/app-user.entity.js'
import { ACCOUNT_EVENTS, AccountSuspendedEvent } from '../events/account-events.js'

/** Mensaje de customer-profile.tsx al cambiar el correo por uno ajeno. */
export const EMAIL_BELONGS_TO_OTHER = 'Este correo ya pertenece a otra cuenta.'

const UserErrors = {
  notFound: () =>
    new DomainException('USER_NOT_FOUND', 'Usuario no encontrado.', HttpStatus.NOT_FOUND),
  cannotSuspendSelf: () =>
    new DomainException(
      'CANNOT_SUSPEND_SELF',
      'No puedes suspender tu propia cuenta.',
      HttpStatus.CONFLICT,
    ),
  lastSuperadmin: () =>
    new DomainException(
      'LAST_SUPERADMIN',
      'Debe quedar al menos un superadministrador activo.',
      HttpStatus.CONFLICT,
    ),
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name)

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hasher: PasswordHasher,
    private readonly passwordReset: PasswordResetService,
    private readonly sessions: SessionService,
    private readonly events: EventEmitter2,
  ) {}

  async getMe(userId: string): Promise<UserResponseDto> {
    const user = await this.dataSource.manager.findOneBy(AppUser, { id: userId })
    if (!user) throw AuthErrors.unauthenticated()
    return UserResponseDto.from(user)
  }

  /** Nombre, correo y teléfono propios; la unicidad del correo la garantiza `uq_app_user_email`. */
  async updateMe(userId: string, dto: UpdateMeDto): Promise<UserResponseDto> {
    const changes: Partial<AppUser> = {}
    if (dto.fullName !== undefined) changes.fullName = dto.fullName
    if (dto.email !== undefined) changes.email = dto.email
    if (dto.phone !== undefined) changes.phone = dto.phone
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
  inviteProvider(
    dto: InviteProviderDto,
    onCreated?: (manager: EntityManager, user: AppUser) => Promise<void>,
  ): Promise<UserResponseDto> {
    return this.invite(dto, onCreated)
  }

  /** Alta de otro superadministrador, con la misma invitación por enlace de un solo uso. */
  inviteSuperadmin(dto: InviteSuperadminDto): Promise<UserResponseDto> {
    return this.invite({ ...dto, role: 'SUPERADMIN' })
  }

  async list(query: AdminUsersQueryDto): Promise<Page<UserResponseDto>> {
    const qb = this.dataSource.manager
      .createQueryBuilder(AppUser, 'u')
      .orderBy('u.created_at', 'DESC')
      .addOrderBy('u.id', 'ASC')
      .take(query.limit)
      .skip(query.offset)
    if (query.role) qb.andWhere('u.role = :role', { role: query.role })
    if (query.active !== undefined) qb.andWhere('u.active = :active', { active: query.active })
    if (query.q) {
      qb.andWhere('(u.full_name ILIKE :q OR u.email ILIKE :q)', {
        q: `%${escapeLike(query.q)}%`,
      })
    }
    const [users, total] = await qb.getManyAndCount()
    return { items: users.map((user) => UserResponseDto.from(user)), total, ...pageOf(query) }
  }

  /**
   * Activa o suspende una cuenta. La suspensión corta el acceso en la siguiente petición (el guard
   * lee `active` de la BD) y revoca sus refresh tokens en la misma transacción. Nadie se suspende a
   * sí mismo, y siempre queda un superadministrador activo: los activos se bloquean (en orden) para
   * que dos suspensiones simultáneas no dejen la plataforma sin ninguno.
   */
  /**
   * Suspender o reactivar. Suspender no cancela los pedidos en curso (D-20): después del commit se
   * emite `account.suspended` y los superadmins reciben la lista para gestionarlos.
   */
  async setActive(actorUserId: string, userId: string, active: boolean): Promise<UserResponseDto> {
    const suspended = await this.dataSource.transaction(async (manager) => {
      const user = await manager.findOne(AppUser, {
        where: { id: userId },
        select: { id: true, role: true },
      })
      if (!user) throw UserErrors.notFound()
      if (!active && user.id === actorUserId) throw UserErrors.cannotSuspendSelf()
      if (!active && user.role === 'SUPERADMIN') {
        // Todos los superadmins activos, en orden de id y antes que nada: dos suspensiones
        // cruzadas esperan una a la otra en vez de bloquearse mutuamente.
        const admins = await manager.find(AppUser, {
          where: { role: 'SUPERADMIN', active: true },
          select: { id: true },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        })
        if (admins.some((admin) => admin.id === userId) && admins.length <= 1) {
          throw UserErrors.lastSuperadmin()
        }
      }
      // Condicional: de dos suspensiones simultáneas, solo una cambia la cuenta y avisa.
      const result = await manager.update(AppUser, { id: userId, active: !active }, { active })
      if (!active) await this.sessions.revokeAll(userId, manager)
      return !active && result.affected === 1 ? user : null
    })
    if (suspended) {
      this.events.emit(
        ACCOUNT_EVENTS.suspended,
        new AccountSuspendedEvent(suspended.id, suspended.role, actorUserId),
      )
    }
    const user = await this.dataSource.manager.findOneByOrFail(AppUser, { id: userId })
    return UserResponseDto.from(user)
  }

  private async invite(
    dto: { email: string; fullName: string; role: InvitationRole },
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

const pageOf = (query: { limit: number; offset: number }) => ({
  limit: query.limit,
  offset: query.offset,
})
