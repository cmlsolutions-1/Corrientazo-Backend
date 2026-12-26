import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import {
  type AuthenticatedUser,
  CurrentUser,
  Public,
  Roles,
} from '../../../common/auth/auth.decorators.js'
import { CatalogErrors } from '../catalog.errors.js'
import {
  CreateCustomMenuOptionDto,
  CustomMenuOptionDto,
  MealServiceQueryDto,
  MenuOptionGroupDto,
  PublicCustomMenuGroupDto,
  UpdateCustomMenuOptionDto,
} from '../dto/custom-menu.dto.js'
import { CustomMenuService } from './custom-menu.service.js'

export const restaurantIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => CatalogErrors.restaurantNotFound(),
})

const optionIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => CatalogErrors.customOptionNotFound(),
})

@ApiTags('menu-option-groups')
@Controller('menu-option-groups')
export class MenuOptionGroupsController {
  constructor(private readonly customMenu: CustomMenuService) {}

  // Catálogo de referencia pequeño (23 filas): sin paginar.
  @Public()
  @Get()
  @ApiOperation({ summary: 'Grupos del "menú al gusto" por servicio' })
  @ApiOkResponse({ type: MenuOptionGroupDto, isArray: true })
  list(@Query() query: MealServiceQueryDto): Promise<MenuOptionGroupDto[]> {
    return this.customMenu.listGroups(query.mealService)
  }
}

@ApiTags('restaurants')
@Controller('restaurants/:restaurantId/custom-menu-options')
export class PublicCustomMenuOptionsController {
  constructor(private readonly customMenu: CustomMenuService) {}

  // Menú pequeño (decenas de opciones por restaurante): sin paginar.
  @Public()
  @Get()
  @ApiOperation({
    summary: 'Menú al gusto de un restaurante: opciones activas agrupadas, con precio',
    description:
      'Con los `id` elegidos se agrega el ítem CUSTOM_MEAL: POST /v1/cart/items ' +
      '{ type: "CUSTOM_MEAL", restaurantId, mealService, optionIds }.',
  })
  @ApiOkResponse({ type: PublicCustomMenuGroupDto, isArray: true })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND (inexistente o suspendido)' })
  list(
    @Param('restaurantId', restaurantIdPipe) restaurantId: string,
    @Query() query: MealServiceQueryDto,
  ): Promise<PublicCustomMenuGroupDto[]> {
    return this.customMenu.listPublic(restaurantId, query.mealService)
  }
}

@ApiTags('restaurant (propio)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@ApiNotFoundResponse({
  description:
    'RESTAURANT_PROFILE_NOT_FOUND o CUSTOM_MENU_OPTION_NOT_FOUND (también si es de otro restaurante)',
})
@Roles('RESTAURANT')
@Controller('restaurant/me/custom-menu-options')
export class OwnCustomMenuOptionsController {
  constructor(private readonly customMenu: CustomMenuService) {}

  // Pocas opciones por restaurante (una veintena en la demo): sin paginar.
  @Get()
  @ApiOperation({ summary: 'Opciones del menú al gusto del restaurante propio' })
  @ApiOkResponse({ type: CustomMenuOptionDto, isArray: true })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MealServiceQueryDto,
  ): Promise<CustomMenuOptionDto[]> {
    return this.customMenu.listOwn(user.id, query.mealService)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Una opción propia' })
  @ApiOkResponse({ type: CustomMenuOptionDto })
  find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', optionIdPipe) id: string,
  ): Promise<CustomMenuOptionDto> {
    return this.customMenu.findOwn(user.id, id)
  }

  @Post()
  @ApiOperation({
    summary: 'Crea una opción',
    description: 'Obligatorios: optionGroupId, name y price.',
  })
  @ApiCreatedResponse({ type: CustomMenuOptionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_OPTION_GROUP' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCustomMenuOptionDto,
  ): Promise<CustomMenuOptionDto> {
    return this.customMenu.create(user.id, dto)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edita, activa o desactiva una opción' })
  @ApiOkResponse({ type: CustomMenuOptionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_OPTION_GROUP' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', optionIdPipe) id: string,
    @Body() dto: UpdateCustomMenuOptionDto,
  ): Promise<CustomMenuOptionDto> {
    return this.customMenu.update(user.id, id, dto)
  }
}
