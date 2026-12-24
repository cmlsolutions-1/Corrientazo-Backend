import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { AppUser } from '../../modules/identity/entities/app-user.entity.js'
import { type AuthenticatedRequest, IS_PUBLIC_KEY } from './auth.decorators.js'
import { AuthErrors } from './auth.errors.js'

export interface AccessTokenPayload {
  sub: string
  role: string
  typ: 'access'
}

/**
 * Guard global: exige `Authorization: Bearer <access token>` salvo en rutas `@Public()`.
 * Además de verificar la firma, lee el usuario: una cuenta desactivada pierde el acceso de
 * inmediato y el rol efectivo es siempre el de la BD, no el del token.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectRepository(AppUser) private readonly users: Repository<AppUser>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const payload = await this.verify(request.headers.authorization)
    const user = await this.users.findOne({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, active: true },
    })
    if (!user) throw AuthErrors.unauthenticated()
    if (!user.active) throw AuthErrors.accountInactive()
    request.user = { id: user.id, email: user.email, role: user.role }
    return true
  }

  private async verify(header: string | undefined): Promise<AccessTokenPayload> {
    const [scheme, token] = header?.split(' ') ?? []
    if (scheme !== 'Bearer' || !token) throw AuthErrors.unauthenticated()
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        algorithms: ['HS256'],
      })
      if (payload.typ !== 'access' || typeof payload.sub !== 'string') throw new Error('typ')
      return payload
    } catch {
      throw AuthErrors.unauthenticated()
    }
  }
}
