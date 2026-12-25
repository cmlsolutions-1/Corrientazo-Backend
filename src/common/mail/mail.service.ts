export interface PasswordResetMail {
  to: string
  fullName: string
  link: string
  expiresAt: Date
}

export interface InvitationMail extends PasswordResetMail {
  role: 'RESTAURANT' | 'COURIER' | 'SUPERADMIN'
}

/**
 * Puerto de correo transaccional. Aún no hay proveedor decidido: se inyecta un adaptador
 * (hoy solo `LogMailService`) y las pruebas lo sustituyen por un doble.
 */
export abstract class MailService {
  abstract sendPasswordReset(mail: PasswordResetMail): Promise<void>
  abstract sendInvitation(mail: InvitationMail): Promise<void>
}
