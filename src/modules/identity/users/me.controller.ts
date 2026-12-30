import { Body, Controller, Get, Patch } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser } from '../../../common/auth/auth.decorators.js'
import { UpdateMeDto } from '../dto/auth.dto.js'
import { UserResponseDto } from '../dto/user-response.dto.js'
import { UsersService } from './users.service.js'

@ApiTags('me')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@Controller('me')
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Cuenta del usuario autenticado' })
  @ApiOkResponse({ type: UserResponseDto })
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserResponseDto> {
    return this.users.getMe(user.id)
  }

  @Patch()
  @ApiOperation({
    summary: 'Actualiza el nombre, el correo y el teléfono propios',
    description:
      'El teléfono es obligatorio para comprar (las cuentas creadas con Google pueden no tenerlo) ' +
      'y se comparte con el domiciliario solo mientras lleva el pedido.',
  })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN: "Este correo ya pertenece a otra cuenta."' })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMeDto,
  ): Promise<UserResponseDto> {
    return this.users.updateMe(user.id, dto)
  }
}
