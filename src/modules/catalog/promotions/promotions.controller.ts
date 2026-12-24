import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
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
import {
  type AuthenticatedUser,
  CurrentUser,
  Public,
  Roles,
} from '../../../common/auth/auth.decorators.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { CatalogErrors } from '../catalog.errors.js'
import {
  CreatePromotionDto,
  CurrentPromotionPageDto,
  CurrentPromotionsQueryDto,
  OwnPromotionDto,
  OwnPromotionPageDto,
  UpdatePromotionDto,
} from '../dto/promotion.dto.js'
import { PromotionsService } from './promotions.service.js'

const promotionIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => CatalogErrors.promotionNotFound(),
})

@ApiTags('promotions')
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Public()
  @Get('current')
  @ApiOperation({ summary: '"Promociones para hoy" (vigencia en America/Bogota)' })
  @ApiOkResponse({ type: CurrentPromotionPageDto })
  current(@Query() query: CurrentPromotionsQueryDto): Promise<CurrentPromotionPageDto> {
    return this.promotions.listCurrent(query)
  }
}

@ApiTags('restaurant (propio)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@ApiNotFoundResponse({
  description:
    'RESTAURANT_PROFILE_NOT_FOUND, PROMOTION_NOT_FOUND o PRODUCT_NOT_FOUND (también si es de otro restaurante)',
})
@Roles('RESTAURANT')
@Controller('restaurant/me/promotions')
export class OwnPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @ApiOperation({ summary: 'Promociones del restaurante propio (incluye pausadas y vencidas)' })
  @ApiOkResponse({ type: OwnPromotionPageDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PageQueryDto,
  ): Promise<OwnPromotionPageDto> {
    return this.promotions.listOwn(user.id, query)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Una promoción propia' })
  @ApiOkResponse({ type: OwnPromotionDto })
  find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', promotionIdPipe) id: string,
  ): Promise<OwnPromotionDto> {
    return this.promotions.findOwn(user.id, id)
  }

  @Post()
  @ApiOperation({
    summary: 'Crea una promoción ligada a un producto (productId) o independiente',
    description:
      'Siempre: name, promoPrice, startsOn, endsOn. Independiente: además description, ' +
      'mealService y originalPrice. Ligada: máximo una por producto.',
  })
  @ApiCreatedResponse({ type: OwnPromotionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_PROMOTION' })
  @ApiConflictResponse({ description: 'PROMOTION_ALREADY_EXISTS o PRODUCT_NOT_PROMOTABLE' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePromotionDto,
  ): Promise<OwnPromotionDto> {
    return this.promotions.create(user.id, dto)
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edita, pausa (active: false) o reactiva una promoción' })
  @ApiOkResponse({ type: OwnPromotionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o INVALID_PROMOTION' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', promotionIdPipe) id: string,
    @Body() dto: UpdatePromotionDto,
  ): Promise<OwnPromotionDto> {
    return this.promotions.update(user.id, id, dto)
  }
}
