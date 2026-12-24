import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import {
  MailService,
  type InvitationMail,
  type PasswordResetMail,
} from '../../src/common/mail/mail.service.js'
import {
  GoogleErrors,
  GoogleIdTokenVerifier,
  type GoogleProfile,
} from '../../src/modules/identity/auth/google-id-token.verifier.js'
import { createTestDatabase, type TestDatabase, testEnv } from './test-database.js'

/** Correo capturado en memoria: las pruebas leen de aquí los enlaces con token. */
export class CapturingMailService extends MailService {
  readonly resets: PasswordResetMail[] = []
  readonly invitations: InvitationMail[] = []

  sendPasswordReset(mail: PasswordResetMail): Promise<void> {
    this.resets.push(mail)
    return Promise.resolve()
  }

  sendInvitation(mail: InvitationMail): Promise<void> {
    this.invitations.push(mail)
    return Promise.resolve()
  }
}

/**
 * Simula la verificación de Google: la credencial `google:<clave>` devuelve el perfil
 * registrado con esa clave; cualquier otra es un token inválido.
 */
export class FakeGoogleVerifier extends GoogleIdTokenVerifier {
  readonly profiles = new Map<string, GoogleProfile>()

  verify(idToken: string): Promise<GoogleProfile> {
    const profile = this.profiles.get(idToken.replace(/^google:/, ''))
    return profile ? Promise.resolve(profile) : Promise.reject(GoogleErrors.invalidToken())
  }
}

export interface TestApp {
  app: NestExpressApplication
  database: TestDatabase
  mail: CapturingMailService
  google: FakeGoogleVerifier
  close(): Promise<void>
}

export const tokenFromLink = (link: string): string => new URL(link).searchParams.get('token') ?? ''

/** BD nueva y migrada + `AppModule` real con correo y Google simulados. */
export async function createTestApp(env: Record<string, string> = {}): Promise<TestApp> {
  const database = await createTestDatabase()
  await database.dataSource.runMigrations()
  Object.assign(process.env, testEnv(database.url, env))

  // Se importa después de fijar el entorno: ConfigModule lo valida al cargar el módulo.
  const { AppModule } = await import('../../src/app.module.js')
  const { configureApp } = await import('../../src/app.setup.js')
  const mail = new CapturingMailService()
  const google = new FakeGoogleVerifier()
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mail)
    .overrideProvider(GoogleIdTokenVerifier)
    .useValue(google)
    .compile()
  const app = configureApp(
    moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true }),
  )
  await app.init()

  return {
    app,
    database,
    mail,
    google,
    async close() {
      await app.close()
      await database.drop()
    },
  }
}
