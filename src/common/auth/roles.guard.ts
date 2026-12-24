import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { UserRole } from '../../modules/identity/entities/app-user.entity.js'
import { type AuthenticatedRequest, ROLES_KEY } from './auth.decorators.js'
import { AuthErrors } from './auth.errors.js'

/** Guard global que aplica `@Roles(...)`. Sin `@Roles`, cualquier usuario autenticado pasa. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (!roles?.length) return true
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user
    if (!user || !roles.includes(user.role)) throw AuthErrors.forbidden()
    return true
  }
}
