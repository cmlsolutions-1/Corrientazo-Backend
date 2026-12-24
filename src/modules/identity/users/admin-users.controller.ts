import { Body, Controller, Post } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { Roles } from '../../../common/auth/auth.decorators.js'
import { InviteProviderDto } from '../dto/auth.dto.js'
import { UserResponseDto } from '../dto/user-response.dto.js'
import { UsersService } from './users.service.js'

@ApiTags('admin')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo superadministradores' })
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Post('invitations')
  @ApiOperation({
    summary: 'Invita a un proveedor: crea la cuenta y envía un enlace para fijar la contraseña',
  })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  invite(@Body() dto: InviteProviderDto): Promise<UserResponseDto> {
    return this.users.inviteProvider(dto)
  }
}
