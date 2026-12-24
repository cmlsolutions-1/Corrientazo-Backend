import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, QueryFailedError } from 'typeorm'
import { AuthErrors } from '../../../common/auth/auth.errors.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import type { GoogleLoginDto, LoginDto, RegisterDto } from '../dto/auth.dto.js'
import type { GoogleSessionResponseDto, SessionResponseDto } from '../dto/user-response.dto.js'
import { AppUser } from '../entities/app-user.entity.js'
import { UserIdentity } from '../entities/user-identity.entity.js'
import { GoogleIdTokenVerifier, type GoogleProfile } from './google-id-token.verifier.js'
import { PasswordHasher } from './password-hasher.js'
import { type ClientContext, SessionService } from './session.service.js'

// Mensajes tal como los muestra el Login del frontend (components/corrientazo-app.tsx).
export const AuthMessages = {
  emailTaken: 'Este correo ya está registrado.',
  invalidCredentials: 'Correo o contraseña incorrectos.',
  googleRoleNotAllowed:
    'Este correo pertenece a un usuario especial. Restaurantes, domiciliarios y administradores no ingresan con Google.',
  googleEmailNotVerified: 'La cuenta de Google no tiene un correo verificado.',
  googleAlreadyLinked: 'Esta cuenta ya está vinculada a otra cuenta de Google.',
}

export const emailTaken = (message = AuthMessages.emailTaken) =>
  new DomainException('EMAIL_TAKEN', message, HttpStatus.CONFLICT)

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) return false
  const driverError = error.driverError as { code?: string; constraint?: string }
  return driverError.code === '23505' && driverError.constraint === constraint
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly google: GoogleIdTokenVerifier,
  ) {}

  /** RN-01: el registro público crea únicamente clientes. */
  async register(dto: RegisterDto, context: ClientContext): Promise<SessionResponseDto> {
    const passwordHash = await this.hasher.hash(dto.password)
    try {
      return await this.dataSource.transaction(async (manager) => {
        const user = await this.insertUser(manager, {
          email: dto.email,
          fullName: dto.fullName,
          role: 'CUSTOMER',
          passwordHash,
          lastLoginAt: new Date(),
        })
        return this.sessions.issue(user, context, manager)
      })
    } catch (error) {
      // La unicidad la garantiza uq_app_user_email, también ante registros simultáneos.
      if (isUniqueViolation(error, 'uq_app_user_email')) throw emailTaken()
      throw error
    }
  }

  /** RN-02: una cuenta inactiva no inicia sesión (solo se informa si la clave es correcta). */
  async login(dto: LoginDto, context: ClientContext): Promise<SessionResponseDto> {
    const user = await this.dataSource.manager
      .createQueryBuilder(AppUser, 'u')
      .addSelect('u.passwordHash')
      .where('u.email = :email', { email: dto.email })
      .getOne()
    const valid = await this.hasher.verify(user?.passwordHash, dto.password)
    if (!user || !valid) {
      throw new DomainException(
        'INVALID_CREDENTIALS',
        AuthMessages.invalidCredentials,
        HttpStatus.UNAUTHORIZED,
      )
    }
    if (!user.active) throw AuthErrors.accountInactive()
    return this.startSession(user, context)
  }

  /**
   * Ingreso con Google (equivalente a `loginWithGoogle` del frontend): busca por
   * `provider_subject` o por correo, vincula la identidad si hace falta y, si no existe, crea un
   * cliente sin contraseña. Rechaza cualquier rol distinto de CUSTOMER (RN-01).
   */
  async loginWithGoogle(
    dto: GoogleLoginDto,
    context: ClientContext,
  ): Promise<GoogleSessionResponseDto> {
    const profile = await this.google.verify(dto.credential)
    if (!profile.email || !profile.emailVerified) {
      throw new DomainException(
        'GOOGLE_EMAIL_NOT_VERIFIED',
        AuthMessages.googleEmailNotVerified,
        HttpStatus.UNAUTHORIZED,
      )
    }
    try {
      return await this.dataSource.transaction(async (manager) => {
        const { user, created } = await this.resolveGoogleUser(manager, profile)
        await manager.update(AppUser, { id: user.id }, { lastLoginAt: new Date() })
        const session = await this.sessions.issue(user, context, manager)
        return { ...session, created }
      })
    } catch (error) {
      if (isUniqueViolation(error, 'uq_user_identity_user')) {
        throw new DomainException(
          'GOOGLE_ALREADY_LINKED',
          AuthMessages.googleAlreadyLinked,
          HttpStatus.CONFLICT,
        )
      }
      // Dos primeros ingresos simultáneos con la misma cuenta de Google: el segundo reintenta.
      if (
        isUniqueViolation(error, 'uq_app_user_email') ||
        isUniqueViolation(error, 'uq_user_identity_subject')
      ) {
        return this.loginWithGoogle(dto, context)
      }
      throw error
    }
  }

  private async resolveGoogleUser(
    manager: EntityManager,
    profile: GoogleProfile,
  ): Promise<{ user: AppUser; created: boolean }> {
    const email = profile.email.trim().toLowerCase()
    const identity = await manager.findOne(UserIdentity, {
      where: { provider: 'GOOGLE', providerSubject: profile.subject },
      relations: { user: true },
    })
    const existing = identity?.user ?? (await manager.findOneBy(AppUser, { email }))

    if (existing) {
      if (existing.role !== 'CUSTOMER') {
        throw new DomainException(
          'GOOGLE_ROLE_NOT_ALLOWED',
          AuthMessages.googleRoleNotAllowed,
          HttpStatus.FORBIDDEN,
        )
      }
      if (!existing.active) throw AuthErrors.accountInactive()
      if (!identity) {
        await manager.insert(UserIdentity, {
          userId: existing.id,
          provider: 'GOOGLE',
          providerSubject: profile.subject,
        })
      }
      if (profile.picture) {
        await manager.update(AppUser, { id: existing.id }, { avatarUrl: profile.picture })
        existing.avatarUrl = profile.picture
      }
      return { user: existing, created: false }
    }

    const user = await this.insertUser(manager, {
      email,
      fullName: googleDisplayName(profile, email),
      role: 'CUSTOMER',
      passwordHash: null,
      avatarUrl: profile.picture?.slice(0, 500) || null,
    })
    await manager.insert(UserIdentity, {
      userId: user.id,
      provider: 'GOOGLE',
      providerSubject: profile.subject,
    })
    return { user, created: true }
  }

  private async startSession(user: AppUser, context: ClientContext): Promise<SessionResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      user.lastLoginAt = new Date()
      await manager.update(AppUser, { id: user.id }, { lastLoginAt: user.lastLoginAt })
      return this.sessions.issue(user, context, manager)
    })
  }

  private async insertUser(manager: EntityManager, values: Partial<AppUser>): Promise<AppUser> {
    const { identifiers } = await manager.insert(AppUser, values)
    return manager.findOneByOrFail(AppUser, { id: identifiers[0].id as string })
  }
}

/**
 * Nombre de una cuenta nueva de Google: el `name` del perfil o, como el frontend, la parte local
 * del correo. Si queda por debajo de los 3 caracteres que exige `ck_app_user_full_name`, se usa
 * el correo completo.
 */
export function googleDisplayName(profile: GoogleProfile, email: string): string {
  const candidate = (profile.name?.trim() || email.split('@')[0]).slice(0, 120)
  return candidate.length >= 3 ? candidate : email.slice(0, 120)
}
