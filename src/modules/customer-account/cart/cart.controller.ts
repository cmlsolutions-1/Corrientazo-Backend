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
  Query,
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
import {
  AddCartItemDto,
  CartDto,
  CartQuoteDto,
  CartQuoteQueryDto,
  UpdateCartItemDto,
} from '../dto/cart.dto.js'
import { CartQuoteService } from './cart-quote.service.js'
import { CartService } from './cart.service.js'

const itemIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => CustomerAccountErrors.cartItemNotFound(),
})

@ApiTags('cliente: carrito')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@Roles('CUSTOMER')
@Controller('cart')
export class CartController {
  constructor(
    private readonly cart: CartService,
    private readonly quotes: CartQuoteService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Mi carrito, con precios vigentes',
    description: 'Las líneas que ya no se pueden comprar salen con available: false e issue.',
  })
  @ApiOkResponse({ type: CartDto })
  get(@CurrentUser() user: AuthenticatedUser): Promise<CartDto> {
    return this.cart.getCart(user.id)
  }

  @Get('quote')
  @ApiOperation({
    summary: 'Vista previa del checkout por restaurante',
    description:
      'Subtotal, distancia en línea recta, tarifa de domicilio, disponibilidad en el momento ' +
      'pedido (ahora o programado), descuentos de Corrientazo (vigentes hoy, D-10), total y ' +
      'motivos de bloqueo. Usa el mismo cálculo que POST /checkouts. Sin domiciliario (Fase 6).',
  })
  @ApiOkResponse({ type: CartQuoteDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'ADDRESS_NOT_FOUND (también si es de otro cliente)' })
  quote(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CartQuoteQueryDto,
  ): Promise<CartQuoteDto> {
    return this.quotes.quote(user.id, query)
  }

  @Post('items')
  @ApiOperation({
    summary: 'Agrega una línea (PRODUCT, PROMOTION o CUSTOM_MEAL)',
    description:
      'El precio lo calcula el servidor. Un producto o una promoción que ya están en el ' +
      'carrito suman la cantidad.',
  })
  @ApiCreatedResponse({ type: CartDto })
  @ApiBadRequestResponse({
    description: 'VALIDATION_ERROR, LINKED_PROMOTION o INVALID_CUSTOM_MEAL',
  })
  @ApiNotFoundResponse({
    description: 'PRODUCT_NOT_FOUND, PROMOTION_NOT_FOUND o RESTAURANT_NOT_FOUND',
  })
  @ApiConflictResponse({
    description:
      'RESTAURANT_CLOSED, PRODUCT_SOLD_OUT, INSUFFICIENT_STOCK, PRODUCT_NOT_AVAILABLE o ' +
      'PROMOTION_NOT_AVAILABLE',
  })
  add(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddCartItemDto): Promise<CartDto> {
    return this.cart.addItem(user.id, dto)
  }

  @Patch('items/:id')
  @ApiOperation({ summary: 'Cambia la cantidad o la nota de una línea' })
  @ApiOkResponse({ type: CartDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'CART_ITEM_NOT_FOUND (también si es de otro cliente)' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', itemIdPipe) id: string,
    @Body() dto: UpdateCartItemDto,
  ): Promise<CartDto> {
    return this.cart.updateItem(user.id, id, dto)
  }

  @Delete('items/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Quita una línea' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'CART_ITEM_NOT_FOUND (también si es de otro cliente)' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', itemIdPipe) id: string,
  ): Promise<void> {
    return this.cart.removeItem(user.id, id)
  }
}
