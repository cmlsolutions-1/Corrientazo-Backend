import { HttpStatus, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, IsNull } from 'typeorm'
import { DomainException } from '../../../common/errors/domain.exception.js'
import { MailService } from '../../../common/mail/mail.service.js'
import type { Env } from '../../../config/env.schema.js'
import type { InvitationRole } from '../dto/auth.dto.js'
import { AppUser } from '../entities/app-user.entity.js'
import { PasswordResetToken } from '../entities/password-reset-token.entity.js'
import { generateOpaqueToken, hashOpaqueToken } from './opaque-token.js'
import { PasswordHasher } from './password-hasher.js'
import { SessionService } from './session.service.js'

export const FORGOT_PASSWORD_MESSAGE =
  'Si el correo está registrado, te enviaremos un enlace para restablecer la contraseña.'

const invalidResetToken = () =>
  new DomainException(
    'RESET_TOKEN_INVALID',
    'El enlace no es válido o ya expiró. Solicita uno nuevo.',
    HttpStatus.BAD_REQUEST,
  )

/**
 * Enlaces de un solo uso para fijar la contraseña (`password_reset_token`): recuperación e
 * invitación de proveedores. El token solo viaja en el enlace; en la BD queda su SHA-256.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name)
  private readonly resetTtlMs: number
  private readonly invitationTtlMs: number
  private readonly appUrl: string

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    this.resetTtlMs = config.get('PASSWORD_RESET_TTL', { infer: true })
    this.invitationTtlMs = config.get('INVITATION_TTL', { infer: true })
    this.appUrl = config.get('APP_PUBLIC_URL', { infer: true })
  }

  /**
   * Solicita la recuperación. Responde lo mismo exista o no el correo; solo las cuentas activas
   * reciben el enlace. Un fallo del envío se registra pero no cambia la respuesta.
   */
  async requestReset(email: string): Promise<void> {
    const user = await this.dataSource.manager.findOneBy(AppUser, { email, active: true })
    if (!user) return
    const { token, expiresAt } = await this.createToken(
      this.dataSource.manager,
      user.id,
      this.resetTtlMs,
    )
    try {
      await this.mail.sendPasswordReset({
        to: user.email,
        fullName: user.fullName,
        link: this.link('/restablecer-contrasena', token),
        expiresAt,
      })
    } catch (error) {
      this.logger.error(
        { err: error, userId: user.id },
        'No se pudo enviar el correo de recuperación',
      )
    }
  }

  /**
   * Fija la contraseña con un token vigente y sin usar. El `UPDATE … WHERE used_at IS NULL`
   * garantiza el uso único aun con dos envíos simultáneos. Invalida los demás enlaces del usuario
   * y cierra todas sus sesiones.
   */
  async resetPassword(token: string, password: string): Promise<void> {
    const passwordHash = await this.hasher.hash(password)
    await this.dataSource.transaction(async (manager) => {
      const result: unknown = await manager.query(
        `UPDATE password_reset_token SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [hashOpaqueToken(token)],
      )
      const rows = (
        Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result
      ) as Array<{
        user_id: string
      }>
      if (!rows.length) throw invalidResetToken()
      const userId = rows[0].user_id
      await manager.update(AppUser, { id: userId }, { passwordHash })
      await manager.update(
        PasswordResetToken,
        { userId, usedAt: IsNull() },
        { usedAt: () => 'now()' },
      )
      await this.sessions.revokeAll(userId, manager)
    })
  }

  /** Crea el enlace de invitación de una cuenta recién creada (proveedor o superadministrador) (dentro de su transacción). */
  async createInvitation(
    manager: EntityManager,
    user: AppUser,
    role: InvitationRole,
  ): Promise<() => Promise<void>> {
    const { token, expiresAt } = await this.createToken(manager, user.id, this.invitationTtlMs)
    // El correo se envía después del commit: devolverlo como tarea evita mandar un enlace de una
    // cuenta que al final no se creó.
    return () =>
      this.mail.sendInvitation({
        to: user.email,
        fullName: user.fullName,
        role,
        link: this.link('/activar-cuenta', token),
        expiresAt,
      })
  }

  private async createToken(manager: EntityManager, userId: string, ttlMs: number) {
    const token = generateOpaqueToken()
    const expiresAt = new Date(Date.now() + ttlMs)
    await manager.insert(PasswordResetToken, {
      userId,
      tokenHash: hashOpaqueToken(token),
      expiresAt,
    })
    return { token, expiresAt }
  }

  private link(path: string, token: string): string {
    const url = new URL(path, this.appUrl)
    url.searchParams.set('token', token)
    return url.toString()
  }
}
