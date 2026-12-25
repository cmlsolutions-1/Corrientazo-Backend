import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { PageQueryDto } from '../../common/pagination/page.dto.js'
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.js'
import {
  AdminReviewDto,
  AdminReviewPageDto,
  AdminReviewsQueryDto,
  CreateReviewDto,
  OwnReviewDto,
  PhotoUploadDto,
  PhotoUploadRequestDto,
  PublicReviewPageDto,
  RespondReviewDto,
  RestaurantReviewDto,
  RestaurantReviewPageDto,
} from './dto/review.dto.js'
import { ReviewModerationService } from './review-moderation.service.js'
import { ReviewsErrors } from './reviews.errors.js'
import { ReviewsService } from './reviews.service.js'

const orderIdPipe = new ParseUUIDPipe({ exceptionFactory: () => ReviewsErrors.orderNotFound() })
const reviewIdPipe = new ParseUUIDPipe({ exceptionFactory: () => ReviewsErrors.reviewNotFound() })
const restaurantIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ReviewsErrors.restaurantNotFound(),
})
const productIdPipe = new ParseUUIDPipe({ exceptionFactory: () => ReviewsErrors.productNotFound() })

@ApiTags('reviews')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@Roles('CUSTOMER')
@Controller()
export class CustomerReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @RateLimit('sensitive')
  @Post('reviews/photo-uploads')
  @ApiOperation({
    summary: 'URL firmada para subir una foto de reseña directo al almacenamiento',
    description:
      'Subir con `PUT` a `uploadUrl` antes de `expiresAt`, con los `headers` indicados (el tipo y ' +
      'el tamaño exacto forman parte de la firma). Después, enviar `key` en `photoKeys`.',
  })
  @ApiCreatedResponse({ type: PhotoUploadDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR (tipo o tamaño no permitidos)' })
  photoUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PhotoUploadRequestDto,
  ): Promise<PhotoUploadDto> {
    return this.reviews.photoUpload(user.id, dto)
  }

  @RateLimit('sensitive')
  @Post('orders/:id/review')
  @ApiOperation({ summary: 'Reseña verificada de un pedido entregado propio (una por pedido)' })
  @ApiCreatedResponse({ type: OwnReviewDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR (incluye más de tres fotos)' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro cliente)' })
  @ApiConflictResponse({ description: 'ORDER_NOT_REVIEWABLE o REVIEW_ALREADY_EXISTS' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_REVIEW_PHOTO' })
  @ApiServiceUnavailableResponse({ description: 'STORAGE_UNAVAILABLE' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) orderId: string,
    @Body() dto: CreateReviewDto,
  ): Promise<OwnReviewDto> {
    return this.reviews.create(user.id, orderId, dto)
  }

  @Get('orders/:id/review')
  @ApiOperation({ summary: 'La reseña propia de un pedido' })
  @ApiOkResponse({ type: OwnReviewDto })
  @ApiNotFoundResponse({ description: 'REVIEW_NOT_FOUND (sin reseña, o pedido de otro cliente)' })
  findOwn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) orderId: string,
  ): Promise<OwnReviewDto> {
    return this.reviews.findOwn(user.id, orderId)
  }
}

@ApiTags('reviews')
@Controller()
export class PublicReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get('restaurants/:id/reviews')
  @ApiOperation({
    summary: 'Reseñas visibles de un restaurante, de la más reciente a la más vieja',
  })
  @ApiOkResponse({ type: PublicReviewPageDto })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  forRestaurant(
    @Param('id', restaurantIdPipe) id: string,
    @Query() page: PageQueryDto,
  ): Promise<PublicReviewPageDto> {
    return this.reviews.listForRestaurant(id, page)
  }

  @Public()
  @Get('products/:id/reviews')
  @ApiOperation({
    summary: 'Reseñas visibles de los pedidos que incluyen el producto (la reseña es del pedido)',
  })
  @ApiOkResponse({ type: PublicReviewPageDto })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND (también si está oculto)' })
  forProduct(
    @Param('id', productIdPipe) id: string,
    @Query() page: PageQueryDto,
  ): Promise<PublicReviewPageDto> {
    return this.reviews.listForProduct(id, page)
  }
}

@ApiTags('restaurant (propio)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@ApiNotFoundResponse({
  description:
    'RESTAURANT_PROFILE_NOT_FOUND o REVIEW_NOT_FOUND (también si es de otro restaurante)',
})
@Roles('RESTAURANT')
@Controller('restaurant/me/reviews')
export class RestaurantReviewsController {
  constructor(private readonly moderation: ReviewModerationService) {}

  @Get()
  @ApiOperation({ summary: 'Reseñas del restaurante propio (incluye las ocultas)' })
  @ApiOkResponse({ type: RestaurantReviewPageDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQueryDto,
  ): Promise<RestaurantReviewPageDto> {
    return this.moderation.listOwn(user.id, page)
  }

  @Post(':id/response')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Responde públicamente (una sola vez)' })
  @ApiOkResponse({ type: RestaurantReviewDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'REVIEW_ALREADY_RESPONDED' })
  respond(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', reviewIdPipe) id: string,
    @Body() dto: RespondReviewDto,
  ): Promise<RestaurantReviewDto> {
    return this.moderation.respond(user.id, id, dto.response)
  }

  @Post(':id/report')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reporta la reseña para moderación de Corrientazo' })
  @ApiOkResponse({ type: RestaurantReviewDto })
  @ApiConflictResponse({ description: 'REVIEW_ALREADY_REPORTED o REVIEW_ALREADY_MODERATED' })
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', reviewIdPipe) id: string,
  ): Promise<RestaurantReviewDto> {
    return this.moderation.report(user.id, id)
  }

  @Delete(':id/report')
  @ApiOperation({ summary: 'Retira el reporte mientras Corrientazo no lo haya revisado' })
  @ApiOkResponse({ type: RestaurantReviewDto })
  @ApiConflictResponse({ description: 'REVIEW_NOT_REPORTED o REVIEW_ALREADY_MODERATED' })
  withdrawReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', reviewIdPipe) id: string,
  ): Promise<RestaurantReviewDto> {
    return this.moderation.withdrawReport(user.id, id)
  }
}

@ApiTags('admin: reseñas')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(private readonly moderation: ReviewModerationService) {}

  @Get()
  @ApiOperation({ summary: 'Cola de moderación (REPORTED), ocultas (HIDDEN) o todas (ALL)' })
  @ApiOkResponse({ type: AdminReviewPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(@Query() query: AdminReviewsQueryDto): Promise<AdminReviewPageDto> {
    return this.moderation.listForModeration(query)
  }

  @Post(':id/hide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Oculta la reseña (sale del público y de la calificación)' })
  @ApiOkResponse({ type: AdminReviewDto })
  @ApiNotFoundResponse({ description: 'REVIEW_NOT_FOUND' })
  @ApiConflictResponse({ description: 'REVIEW_ALREADY_HIDDEN' })
  hide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', reviewIdPipe) id: string,
  ): Promise<AdminReviewDto> {
    return this.moderation.hide(user.id, id)
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Vuelve a mostrar una reseña oculta o descarta su reporte pendiente (queda visible)',
  })
  @ApiOkResponse({ type: AdminReviewDto })
  @ApiNotFoundResponse({ description: 'REVIEW_NOT_FOUND' })
  @ApiConflictResponse({ description: 'REVIEW_NOT_MODERATABLE' })
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', reviewIdPipe) id: string,
  ): Promise<AdminReviewDto> {
    return this.moderation.restore(user.id, id)
  }
}
