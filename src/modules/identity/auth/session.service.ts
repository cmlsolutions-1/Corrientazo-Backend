import { HttpStatus, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, IsNull } from 'typeorm'
import type { AccessTokenPayload } from '../../../common/auth/jwt-auth.guard.js'
import { AuthErrors } from '../../../common/auth/auth.errors.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import type { Env } from '../../../config/env.schema.js'
import { SessionResponseDto, UserResponseDto } from '../dto/user-response.dto.js'
import { AppUser } from '../entities/app-user.entity.js'
import { AuthRefreshToken } from '../entities/auth-refresh-token.entity.js'
import { generateOpaqueToken, hashOpaqueToken } from './opaque-token.js'

/** Datos del cliente HTTP que se guardan con cada sesión. */
export interface ClientContext {
  userAgent?: string
  ipAddress?: string
}

const invalidRefreshToken = () =>
  new DomainException(
    'INVALID_REFRESH_TOKEN',
    'La sesión expiró. Inicia sesión de nuevo.',
    HttpStatus.UNAUTHORIZED,
  )

type RotationResult =
  | { kind: 'rotated'; user: AppUser; session: SessionResponseDto }
  | { kind: 'invalid' }
  | { kind: 'reused'; userId: string }
  | { kind: 'inactive' }

/**
 * Sesiones: access token JWT (HS256, vida corta) + refresh token opaco guardado como SHA-256 en
 * `auth_refresh_token`, que se rota en cada renovación.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name)
  private readonly accessTtlMs: number
  private readonly refreshTtlMs: number

  constructor(
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly dataSource: DataSource,
    config: ConfigService<Env, true>,
  ) {
    this.accessTtlMs = config.get('JWT_ACCESS_TTL', { infer: true })
    this.refreshTtlMs = config.get('JWT_REFRESH_TTL', { infer: true })
  }

  /** Crea una sesión nueva. Con `manager` participa en la transacción del llamador. */
  async issue(
    user: AppUser,
    context: ClientContext,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<SessionResponseDto> {
    const refreshToken = generateOpaqueToken()
    const refreshTokenExpiresAt = new Date(Date.now() + this.refreshTtlMs)
    await manager.insert(AuthRefreshToken, {
      userId: user.id,
      tokenHash: hashOpaqueToken(refreshToken),
      expiresAt: refreshTokenExpiresAt,
      userAgent: context.userAgent?.slice(0, 300) ?? null,
      ipAddress: context.ipAddress ?? null,
    })
    const payload: AccessTokenPayload = { sub: user.id, role: user.role, typ: 'access' }
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: Math.floor(this.accessTtlMs / 1000),
      algorithm: 'HS256',
    })
    return {
      accessToken,
      expiresIn: Math.floor(this.accessTtlMs / 1000),
      refreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      user: UserResponseDto.from(user),
    }
  }

  /**
   * Rota el refresh token: lo revoca y emite una sesión nueva en la misma transacción.
   * El `UPDATE … WHERE revoked_at IS NULL` hace que dos renovaciones simultáneas del mismo token
   * no puedan ganar ambas. Si llega un token ya revocado (posible robo), se revocan todas las
   * sesiones activas del usuario.
   */
  async rotate(refreshToken: string, context: ClientContext): Promise<SessionResponseDto> {
    const tokenHash = hashOpaqueToken(refreshToken)
    const result = await this.dataSource.transaction(async (manager): Promise<RotationResult> => {
      const rows: Array<{ user_id: string }> = await manager.query(
        `UPDATE auth_refresh_token SET revoked_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [tokenHash],
      )
      // pg devuelve [filas, conteo] para UPDATE a través de TypeORM.
      const updated = (Array.isArray(rows[0]) ? rows[0] : rows) as Array<{ user_id: string }>
      if (!updated.length) {
        const previous = await manager.findOne(AuthRefreshToken, {
          where: { tokenHash },
          select: { userId: true, revokedAt: true },
        })
        return previous?.revokedAt
          ? { kind: 'reused', userId: previous.userId }
          : { kind: 'invalid' }
      }
      const user = await manager.findOneBy(AppUser, { id: updated[0].user_id })
      if (!user?.active) return { kind: 'inactive' }
      return { kind: 'rotated', user, session: await this.issue(user, context, manager) }
    })

    switch (result.kind) {
      case 'rotated':
        return result.session
      case 'reused':
        this.logger.warn({ userId: result.userId }, 'Reutilización de refresh token revocado')
        await this.revokeAll(result.userId)
        throw invalidRefreshToken()
      case 'inactive':
        throw AuthErrors.accountInactive()
      case 'invalid':
        throw invalidRefreshToken()
    }
  }

  /** Cierra una sesión del usuario. Es idempotente: un token ajeno o ya revocado no hace nada. */
  async revoke(userId: string, refreshToken: string): Promise<void> {
    await this.dataSource.manager.update(
      AuthRefreshToken,
      { userId, tokenHash: hashOpaqueToken(refreshToken), revokedAt: IsNull() },
      { revokedAt: () => 'now()' },
    )
  }

  /** Revoca todas las sesiones activas del usuario (reutilización detectada o cambio de clave). */
  async revokeAll(userId: string, manager: EntityManager = this.dataSource.manager): Promise<void> {
    await manager.update(
      AuthRefreshToken,
      { userId, revokedAt: IsNull() },
      { revokedAt: () => 'now()' },
    )
  }
}
