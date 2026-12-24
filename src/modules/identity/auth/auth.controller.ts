import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common'
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { ThrottlerGuard } from '@nestjs/throttler'
import type { Request } from 'express'
import {
  type AuthenticatedUser,
  CurrentUser,
  Public,
} from '../../../common/auth/auth.decorators.js'
import {
  ForgotPasswordDto,
  GoogleLoginDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
} from '../dto/auth.dto.js'
import {
  GoogleSessionResponseDto,
  MessageResponseDto,
  SessionResponseDto,
} from '../dto/user-response.dto.js'
import { AuthService } from './auth.service.js'
import { FORGOT_PASSWORD_MESSAGE, PasswordResetService } from './password-reset.service.js'
import { type ClientContext, SessionService } from './session.service.js'

const clientContext = (req: Request): ClientContext => ({
  userAgent: req.headers['user-agent'],
  ipAddress: req.ip,
})

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Registro público (crea solo cuentas de cliente, RN-01)' })
  @ApiCreatedResponse({ type: SessionResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN: "Este correo ya está registrado."' })
  register(@Body() dto: RegisterDto, @Req() req: Request): Promise<SessionResponseDto> {
    return this.auth.register(dto, clientContext(req))
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inicio de sesión con correo y contraseña' })
  @ApiOkResponse({ type: SessionResponseDto })
  @ApiUnauthorizedResponse({ description: 'INVALID_CREDENTIALS' })
  @ApiForbiddenResponse({ description: 'ACCOUNT_INACTIVE' })
  @ApiTooManyRequestsResponse({ description: 'Demasiados intentos desde la misma IP' })
  login(@Body() dto: LoginDto, @Req() req: Request): Promise<SessionResponseDto> {
    return this.auth.login(dto, clientContext(req))
  }

  @Public()
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ingreso con Google: abre o crea una cuenta de cliente; rechaza otros roles',
  })
  @ApiOkResponse({ type: GoogleSessionResponseDto })
  @ApiUnauthorizedResponse({ description: 'GOOGLE_TOKEN_INVALID o GOOGLE_EMAIL_NOT_VERIFIED' })
  @ApiForbiddenResponse({ description: 'GOOGLE_ROLE_NOT_ALLOWED o ACCOUNT_INACTIVE' })
  @ApiConflictResponse({ description: 'GOOGLE_ALREADY_LINKED' })
  @ApiServiceUnavailableResponse({ description: 'GOOGLE_NOT_CONFIGURED' })
  google(@Body() dto: GoogleLoginDto, @Req() req: Request): Promise<GoogleSessionResponseDto> {
    return this.auth.loginWithGoogle(dto, clientContext(req))
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Renueva la sesión y rota el refresh token' })
  @ApiOkResponse({ type: SessionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'INVALID_REFRESH_TOKEN (vencido, desconocido o reutilizado)',
  })
  @ApiForbiddenResponse({ description: 'ACCOUNT_INACTIVE' })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request): Promise<SessionResponseDto> {
    return this.sessions.rotate(dto.refreshToken, clientContext(req))
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cierra la sesión: revoca el refresh token del usuario' })
  @ApiNoContentResponse({ description: 'Sesión cerrada (idempotente)' })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RefreshTokenDto,
  ): Promise<void> {
    await this.sessions.revoke(user.id, dto.refreshToken)
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Solicita un enlace de recuperación (no revela si el correo existe)' })
  @ApiAcceptedResponse({ type: MessageResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Demasiados intentos desde la misma IP' })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    await this.passwordReset.requestReset(dto.email)
    return { message: FORGOT_PASSWORD_MESSAGE }
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Fija una contraseña nueva con el token del enlace (recuperación o invitación)',
  })
  @ApiNoContentResponse({ description: 'Contraseña actualizada; se cierran todas las sesiones' })
  @ApiBadRequestResponse({ description: 'RESET_TOKEN_INVALID (vencido o ya usado)' })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.passwordReset.resetPassword(dto.token, dto.password)
  }
}
