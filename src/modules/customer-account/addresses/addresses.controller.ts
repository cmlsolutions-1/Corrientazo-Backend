import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { CustomerAccountErrors } from '../customer-account.errors.js'
import { AddressDto, CreateAddressDto, UpdateAddressDto } from '../dto/address.dto.js'
import { AddressesService } from './addresses.service.js'

const addressIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => CustomerAccountErrors.addressNotFound(),
})

@ApiTags('cliente: direcciones')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@ApiNotFoundResponse({ description: 'ADDRESS_NOT_FOUND (también si es de otro cliente)' })
@Roles('CUSTOMER')
@Controller('me/addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  @ApiOperation({ summary: 'Mis direcciones (la principal primero)' })
  @ApiOkResponse({ type: AddressDto, isArray: true })
  list(@CurrentUser() user: AuthenticatedUser): Promise<AddressDto[]> {
    return this.addresses.list(user.id)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Una dirección propia' })
  @ApiOkResponse({ type: AddressDto })
  find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', addressIdPipe) id: string,
  ): Promise<AddressDto> {
    return this.addresses.findOwn(user.id, id)
  }

  @Post()
  @ApiOperation({
    summary: 'Guarda una dirección',
    description:
      'Obligatorios: label, cityId, sector y addressLine. La primera dirección queda como principal.',
  })
  @ApiCreatedResponse({ type: AddressDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_CITY' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAddressDto,
  ): Promise<AddressDto> {
    return this.addresses.create(user.id, dto)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edita una dirección o la marca como principal (isDefault: true)' })
  @ApiOkResponse({ type: AddressDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_CITY' })
  @ApiConflictResponse({ description: 'DEFAULT_ADDRESS_REQUIRED (desmarcar la principal)' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', addressIdPipe) id: string,
    @Body() dto: UpdateAddressDto,
  ): Promise<AddressDto> {
    return this.addresses.update(user.id, id, dto)
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Elimina una dirección',
    description: 'Si era la principal, pasa a serlo la más antigua de las restantes.',
  })
  @ApiNoContentResponse()
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', addressIdPipe) id: string,
  ): Promise<void> {
    return this.addresses.remove(user.id, id)
  }
}
