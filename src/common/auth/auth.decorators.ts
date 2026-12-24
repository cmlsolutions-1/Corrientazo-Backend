import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common'
import type { Request } from 'express'
import type { UserRole } from '../../modules/identity/entities/app-user.entity.js'

/** Usuario autenticado que `JwtAuthGuard` deja en la petición (rol y estado leídos de la BD). */
export interface AuthenticatedUser {
  id: string
  email: string
  role: UserRole
}

export type AuthenticatedRequest = Request & { user?: AuthenticatedUser }

export const IS_PUBLIC_KEY = 'auth:isPublic'
export const ROLES_KEY = 'auth:roles'

/** Ruta sin autenticación (login, registro, health…). Todas las demás exigen JWT. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)

/** Restringe la ruta a los roles indicados (se evalúa después de `JwtAuthGuard`). */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles)

/** Inyecta el usuario autenticado en el handler. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user
    if (!user) throw new Error('@CurrentUser() se usó en una ruta pública')
    return user
  },
)
