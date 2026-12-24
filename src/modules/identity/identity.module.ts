import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { APP_GUARD } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'
import { ThrottlerModule } from '@nestjs/throttler'
import { TypeOrmModule } from '@nestjs/typeorm'
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard.js'
import { RolesGuard } from '../../common/auth/roles.guard.js'
import { MailModule } from '../../common/mail/mail.module.js'
import type { Env } from '../../config/env.schema.js'
import { AuthController } from './auth/auth.controller.js'
import { AuthService } from './auth/auth.service.js'
import {
  GoogleAuthLibraryVerifier,
  GoogleIdTokenVerifier,
} from './auth/google-id-token.verifier.js'
import { PasswordHasher } from './auth/password-hasher.js'
import { PasswordResetService } from './auth/password-reset.service.js'
import { SessionService } from './auth/session.service.js'
import { AppUser } from './entities/app-user.entity.js'
import { AuthRefreshToken } from './entities/auth-refresh-token.entity.js'
import { PasswordResetToken } from './entities/password-reset-token.entity.js'
import { UserIdentity } from './entities/user-identity.entity.js'
import { AdminUsersController } from './users/admin-users.controller.js'
import { MeController } from './users/me.controller.js'
import { UsersService } from './users/users.service.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([AppUser, UserIdentity, AuthRefreshToken, PasswordResetToken]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
    // Límite por IP para login y forgot (se aplica con @UseGuards(ThrottlerGuard)).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            name: 'auth',
            ttl: config.get('AUTH_THROTTLE_TTL', { infer: true }),
            limit: config.get('AUTH_THROTTLE_LIMIT', { infer: true }),
          },
        ],
        errorMessage: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
      }),
    }),
    MailModule,
  ],
  controllers: [AuthController, MeController, AdminUsersController],
  providers: [
    AuthService,
    SessionService,
    PasswordResetService,
    PasswordHasher,
    UsersService,
    { provide: GoogleIdTokenVerifier, useClass: GoogleAuthLibraryVerifier },
    // Orden: primero autenticación (JWT) y luego autorización por rol.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  // Alta de domiciliarios (logística) con la misma invitación.
  exports: [UsersService],
})
export class IdentityModule {}
