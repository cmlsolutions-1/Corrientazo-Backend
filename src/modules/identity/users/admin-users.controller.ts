import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import {
  AdminUsersQueryDto,
  InviteProviderDto,
  InviteSuperadminDto,
  UpdateUserStatusDto,
} from '../dto/auth.dto.js'
import { UserPageDto, UserResponseDto } from '../dto/user-response.dto.js'
import { UsersService } from './users.service.js'

export const userIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new DomainException('USER_NOT_FOUND', 'Usuario no encontrado.', HttpStatus.NOT_FOUND),
})

@ApiTags('admin')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo superadministradores' })
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Usuarios, filtrados por rol, estado o texto' })
  @ApiOkResponse({ type: UserPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(@Query() query: AdminUsersQueryDto): Promise<UserPageDto> {
    return this.users.list(query)
  }

  @Post('invitations')
  @ApiOperation({
    summary: 'Invita a un proveedor: crea la cuenta y envía un enlace para fijar la contraseña',
  })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  invite(@Body() dto: InviteProviderDto): Promise<UserResponseDto> {
    return this.users.inviteProvider(dto)
  }

  @Post('superadmins')
  @ApiOperation({
    summary: 'Dar de alta otro superadministrador (invitación por enlace, sin contraseña)',
  })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  inviteSuperadmin(@Body() dto: InviteSuperadminDto): Promise<UserResponseDto> {
    return this.users.inviteSuperadmin(dto)
  }

  @Patch(':id/status')
  @ApiOperation({
    summary: 'Activar o suspender una cuenta',
    description:
      'Suspender corta el acceso desde la siguiente petición (403 ACCOUNT_INACTIVE) y revoca sus ' +
      'sesiones. No se puede suspender la propia cuenta ni al último superadministrador activo. ' +
      'Sus pedidos en curso no se cancelan (D-20): los superadmins reciben un aviso con la lista.',
  })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'USER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'CANNOT_SUSPEND_SELF o LAST_SUPERADMIN' })
  setStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', userIdPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ): Promise<UserResponseDto> {
    return this.users.setActive(user.id, id, dto.active)
  }
}
