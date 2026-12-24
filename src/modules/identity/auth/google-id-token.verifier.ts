import { HttpStatus, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { OAuth2Client } from 'google-auth-library'
import { DomainException } from '../../../common/errors/domain.exception.js'
import type { Env } from '../../../config/env.schema.js'

export interface GoogleProfile {
  subject: string
  email: string
  emailVerified: boolean
  name?: string
  picture?: string
}

/** Puerto: valida un ID token de Google Identity Services. Las pruebas lo simulan. */
export abstract class GoogleIdTokenVerifier {
  /** Lanza `DomainException` si no está configurado o el token no es válido. */
  abstract verify(idToken: string): Promise<GoogleProfile>
}

// Mensajes de corrientazo/app/api/auth/google/route.ts.
export const GoogleErrors = {
  notConfigured: () =>
    new DomainException(
      'GOOGLE_NOT_CONFIGURED',
      'El inicio con Google todavía no está configurado.',
      HttpStatus.SERVICE_UNAVAILABLE,
    ),
  invalidToken: () =>
    new DomainException(
      'GOOGLE_TOKEN_INVALID',
      'No fue posible validar la cuenta con Google. Intenta nuevamente.',
      HttpStatus.UNAUTHORIZED,
    ),
}

/** Adaptador con `google-auth-library`: firma, emisor, vencimiento y audiencia (`GOOGLE_CLIENT_ID`). */
@Injectable()
export class GoogleAuthLibraryVerifier extends GoogleIdTokenVerifier {
  private readonly clientId: string | undefined
  private readonly client: OAuth2Client

  constructor(config: ConfigService<Env, true>) {
    super()
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true })
    this.client = new OAuth2Client(this.clientId)
  }

  async verify(idToken: string): Promise<GoogleProfile> {
    if (!this.clientId) throw GoogleErrors.notConfigured()
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId })
      const payload = ticket.getPayload()
      if (!payload?.sub) throw new Error('sin sub')
      return {
        subject: payload.sub,
        email: payload.email ?? '',
        emailVerified: payload.email_verified === true,
        name: payload.name,
        picture: payload.picture,
      }
    } catch {
      throw GoogleErrors.invalidToken()
    }
  }
}
