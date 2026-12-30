import type { UserRole } from '../entities/app-user.entity.js'

/** Eventos de dominio de cuentas (se emiten después del commit). */
export const ACCOUNT_EVENTS = {
  suspended: 'account.suspended',
} as const

/**
 * Un superadmin suspendió una cuenta que estaba activa (D-20). Sus pedidos en curso no se
 * cancelan: `NotificationsListener` avisa a los superadmins con la lista para que los gestionen.
 */
export class AccountSuspendedEvent {
  constructor(
    readonly userId: string,
    readonly role: UserRole,
    readonly actorUserId: string,
  ) {}
}
