import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Env } from '../../config/env.schema.js'
import { type InvitationMail, MailService, type PasswordResetMail } from './mail.service.js'

/**
 * Adaptador sin proveedor: no envía correos, solo deja constancia en el log.
 *
 * El enlace (que contiene un token de un solo uso) y el destinatario solo se registran si
 * `NODE_ENV=development` **y** `MAIL_DEV_LOG_LINKS=true`. En cualquier otro caso el log no
 * incluye ni el token ni el correo.
 */
@Injectable()
export class LogMailService extends MailService {
  private readonly logger = new Logger('Mail')
  private readonly logLinks: boolean

  constructor(config: ConfigService<Env, true>) {
    super()
    this.logLinks =
      config.get('NODE_ENV', { infer: true }) === 'development' &&
      config.get('MAIL_DEV_LOG_LINKS', { infer: true })
  }

  sendPasswordReset(mail: PasswordResetMail): Promise<void> {
    this.record('Recuperación de contraseña', mail)
    return Promise.resolve()
  }

  sendInvitation(mail: InvitationMail): Promise<void> {
    this.record(`Invitación de proveedor (${mail.role})`, mail)
    return Promise.resolve()
  }

  private record(subject: string, mail: PasswordResetMail): void {
    if (this.logLinks) {
      this.logger.warn(
        { to: mail.to, link: mail.link, expiresAt: mail.expiresAt },
        `[DESARROLLO] Correo no enviado: ${subject}`,
      )
    } else {
      this.logger.warn(`Correo no enviado (sin proveedor de correo): ${subject}`)
    }
  }
}
