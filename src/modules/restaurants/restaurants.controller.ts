import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import {
  type AuthenticatedUser,
  CurrentUser,
  Public,
  Roles,
} from '../../common/auth/auth.decorators.js'
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.js'
import { AvailabilityService } from './availability/availability.service.js'
import {
  ListRestaurantsQueryDto,
  PublicRestaurantDto,
  RestaurantPageDto,
  RestaurantProfileDto,
  UpdateRestaurantProfileDto,
} from './dto/restaurant.dto.js'
import { ImageUploadDto, ImageUploadRequestDto } from './images/image.dto.js'
import {
  AvailabilityQueryDto,
  AvailabilityResponseDto,
  ServicesResponseDto,
  UpdateServicesDto,
} from './dto/services.dto.js'
import { RestaurantErrors } from './restaurant.errors.js'
import { RestaurantsService } from './restaurants.service.js'

/** Un id mal formado es un restaurante que no existe: 404, sin el mensaje en inglés de Nest. */
const restaurantIdPipe = new ParseUUIDPipe({ exceptionFactory: () => RestaurantErrors.notFound() })

@ApiTags('restaurants')
@Controller('restaurants')
export class RestaurantsController {
  constructor(
    private readonly restaurants: RestaurantsService,
    private readonly availability: AvailabilityService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Restaurantes activos (catálogo público), opcionalmente por ciudad' })
  @ApiOkResponse({ type: RestaurantPageDto })
  list(@Query() query: ListRestaurantsQueryDto): Promise<RestaurantPageDto> {
    return this.restaurants.listPublic(query)
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Detalle público de un restaurante por su slug' })
  @ApiOkResponse({ type: PublicRestaurantDto })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  findBySlug(@Param('slug') slug: string): Promise<PublicRestaurantDto> {
    return this.restaurants.findPublicBySlug(slug)
  }

  @Public()
  @Get(':id/availability')
  @ApiOperation({
    summary: 'Disponibilidad horaria ("Disponible ahora / Fuera de horario") en America/Bogota',
  })
  @ApiOkResponse({ type: AvailabilityResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  async availabilityOf(
    @Param('id', restaurantIdPipe) id: string,
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityResponseDto> {
    const at = query.at ? new Date(query.at) : new Date()
    const result = await this.availability.check(id, query.mealServices, at)
    return { ...result, evaluatedAt: at.toISOString() }
  }
}

@ApiTags('restaurant (propio)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@ApiNotFoundResponse({ description: 'RESTAURANT_PROFILE_NOT_FOUND' })
@Roles('RESTAURANT')
@Controller('restaurant/me')
export class OwnRestaurantController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Get()
  @ApiOperation({ summary: 'Perfil y reglas de programación del restaurante propio' })
  @ApiOkResponse({ type: RestaurantProfileDto })
  getProfile(@CurrentUser() user: AuthenticatedUser): Promise<RestaurantProfileDto> {
    return this.restaurants.getProfile(user.id)
  }

  @Patch()
  @ApiOperation({
    summary: 'Actualiza el perfil (nombre, descripción, imagen, ubicación) y las reglas',
    description:
      'Solo cambia lo enviado. La ciudad, el estado, la comisión y el slug son del admin (se ' +
      'rechazan); renombrar no cambia el slug.',
  })
  @ApiOkResponse({ type: RestaurantProfileDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR (incluye campos no editables)' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_IMAGE (clave ajena o sin subir)' })
  @ApiServiceUnavailableResponse({ description: 'STORAGE_UNAVAILABLE' })
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateRestaurantProfileDto,
  ): Promise<RestaurantProfileDto> {
    return this.restaurants.updateProfile(user.id, dto)
  }

  @RateLimit('sensitive')
  @Post('images/uploads')
  @ApiOperation({
    summary: 'URL firmada para subir una imagen (restaurante, producto o promoción)',
    description:
      'Subir con `PUT` a `uploadUrl` antes de `expiresAt`, con los `headers` indicados (el tipo ' +
      'y el tamaño exacto forman parte de la firma). Después, enviar `key` como `imageUrl` en ' +
      'PATCH /v1/restaurant/me, o al crear o editar el producto o la promoción.',
  })
  @ApiCreatedResponse({ type: ImageUploadDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR (tipo o tamaño no permitidos)' })
  @ApiServiceUnavailableResponse({ description: 'STORAGE_UNAVAILABLE' })
  imageUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ImageUploadRequestDto,
  ): Promise<ImageUploadDto> {
    return this.restaurants.imageUpload(user.id, dto)
  }

  @Get('services')
  @ApiOperation({ summary: 'Servicios (desayuno, almuerzo, cena) y franjas por día' })
  @ApiOkResponse({ type: ServicesResponseDto })
  getServices(@CurrentUser() user: AuthenticatedUser): Promise<ServicesResponseDto> {
    return this.restaurants.getServices(user.id)
  }

  @Put('services')
  @ApiOperation({
    summary: 'Reemplaza el estado y las franjas de los servicios enviados',
    description:
      'Cada servicio enviado queda exactamente como viene (sus franjas anteriores se borran). ' +
      'Los servicios que no se envían no cambian.',
  })
  @ApiOkResponse({ type: ServicesResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_SCHEDULE' })
  replaceServices(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateServicesDto,
  ): Promise<ServicesResponseDto> {
    return this.restaurants.replaceServices(user.id, dto)
  }
}
