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
  CreateProductDto,
  ListProductsQueryDto,
  OwnProductDto,
  OwnProductPageDto,
  OwnProductsQueryDto,
  ProductDetailDto,
  ProductPageDto,
  UpdateProductDto,
} from '../dto/product.dto.js'
import { ProductsService } from './products.service.js'

/** Un id mal formado es un producto que no existe. */
const productIdPipe = new ParseUUIDPipe({ exceptionFactory: () => CatalogErrors.productNotFound() })

@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Catálogo público: productos visibles y no agotados de restaurantes activos',
  })
  @ApiOkResponse({ type: ProductPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(@Query() query: ListProductsQueryDto): Promise<ProductPageDto> {
    return this.products.listPublic(query)
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Detalle con ingredientes, alérgenos y promoción vigente' })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND (también si está oculto)' })
  find(@Param('id', productIdPipe) id: string): Promise<ProductDetailDto> {
    return this.products.findPublic(id)
  }
}

@ApiTags('restaurant (propio)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@ApiNotFoundResponse({
  description:
    'RESTAURANT_PROFILE_NOT_FOUND o PRODUCT_NOT_FOUND (también si es de otro restaurante)',
})
@Roles('RESTAURANT')
@Controller('restaurant/me/products')
export class OwnProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiOperation({ summary: 'Productos del restaurante propio (incluye ocultos y agotados)' })
  @ApiOkResponse({ type: OwnProductPageDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: OwnProductsQueryDto,
  ): Promise<OwnProductPageDto> {
    return this.products.listOwn(user.id, query)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Un producto propio' })
  @ApiOkResponse({ type: OwnProductDto })
  find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', productIdPipe) id: string,
  ): Promise<OwnProductDto> {
    return this.products.findOwn(user.id, id)
  }

  @Post()
  @ApiOperation({
    summary: 'Crea un producto',
    description: 'Obligatorios: name, mealService, productType, price y stock.',
  })
  @ApiCreatedResponse({ type: OwnProductDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProductDto,
  ): Promise<OwnProductDto> {
    return this.products.create(user.id, dto)
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edita un producto: datos, agotar (soldOut), ocultar (active), inventario (stock)',
    description:
      'ingredients y allergens, si se envían, reemplazan la lista completa. El inventario es un ' +
      'valor absoluto.',
  })
  @ApiOkResponse({ type: OwnProductDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', productIdPipe) id: string,
    @Body() dto: UpdateProductDto,
  ): Promise<OwnProductDto> {
    return this.products.update(user.id, id, dto)
  }
}
