import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { restaurantIdPipe } from '../../finance/admin/admin-finance.controller.js'
import {
  AdminRestaurantDto,
  AdminRestaurantPageDto,
  AdminRestaurantsQueryDto,
  CreateRestaurantDto,
  UpdateAdminRestaurantDto,
} from './admin-restaurant.dto.js'
import { AdminRestaurantsService } from './admin-restaurants.service.js'

@ApiTags('admin: proveedores')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin/restaurants')
export class AdminRestaurantsController {
  constructor(private readonly restaurants: AdminRestaurantsService) {}

  @Get()
  @ApiOperation({ summary: 'Restaurantes, con su dueño, comisión y cuenta vinculada' })
  @ApiOkResponse({ type: AdminRestaurantPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(@Query() query: AdminRestaurantsQueryDto): Promise<AdminRestaurantPageDto> {
    return this.restaurants.list(query)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Un restaurante' })
  @ApiOkResponse({ type: AdminRestaurantDto })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  detail(@Param('id', restaurantIdPipe) id: string): Promise<AdminRestaurantDto> {
    return this.restaurants.detail(id)
  }

  @Post()
  @ApiOperation({
    summary: 'Dar de alta un restaurante (RN-31)',
    description:
      'Crea el usuario RESTAURANT sin contraseña y le envía la invitación (Fase 1); el restaurante ' +
      'nace con la comisión por defecto vigente en su ciudad y sus tres servicios inactivos. Las ' +
      'coordenadas las marca el admin en el mapa (D-3, sin geocodificación).',
  })
  @ApiCreatedResponse({ type: AdminRestaurantDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  @ApiUnprocessableEntityResponse({ description: 'CITY_NOT_FOUND' })
  create(@Body() dto: CreateRestaurantDto): Promise<AdminRestaurantDto> {
    return this.restaurants.create(dto)
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Cambiar la comisión (solo pedidos futuros) o suspender/activar el restaurante',
    description:
      'Suspender no cancela sus pedidos en curso (D-20): los superadmins reciben un aviso con la ' +
      'lista para reasignarlos o gestionarlos.',
  })
  @ApiOkResponse({ type: AdminRestaurantDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', restaurantIdPipe) id: string,
    @Body() dto: UpdateAdminRestaurantDto,
  ): Promise<AdminRestaurantDto> {
    return this.restaurants.update(id, dto, user.id)
  }
}
