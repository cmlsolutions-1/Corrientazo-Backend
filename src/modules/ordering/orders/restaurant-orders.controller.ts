import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import {
  RestaurantOrderDetailDto,
  RestaurantOrderPageDto,
  RestaurantOrdersQueryDto,
  RestaurantTransitionDto,
} from '../dto/order.dto.js'
import { orderIdPipe } from './customer-orders.controller.js'
import { OrderTransitionsService } from './order-transitions.service.js'
import { OrdersService } from './orders.service.js'

@ApiTags('restaurante: pedidos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@Roles('RESTAURANT')
@Controller('restaurant/me/orders')
export class RestaurantOrdersController {
  constructor(
    private readonly ownership: RestaurantOwnershipService,
    private readonly orders: OrdersService,
    private readonly transitions: OrderTransitionsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Cola de pedidos y filtros del panel' })
  @ApiOkResponse({ type: RestaurantOrderPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: RestaurantOrdersQueryDto,
  ): Promise<RestaurantOrderPageDto> {
    return this.orders.listForRestaurant(await this.ownership.restaurantIdOf(user.id), query)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detalle de un pedido del restaurante',
    description:
      'Incluye la entrega y el QR de recogida (`delivery.pickupQr`) desde READY hasta que el ' +
      'domiciliario lo escanea. Es el único rol que lo recibe.',
  })
  @ApiOkResponse({ type: RestaurantOrderDetailDto })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro restaurante)' })
  async detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
  ): Promise<RestaurantOrderDetailDto> {
    return this.orders.detailForRestaurant(await this.ownership.restaurantIdOf(user.id), id)
  }

  @Post(':id/transitions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Avanza el pedido: CONFIRMED, REJECTED, PREPARING o READY',
    description:
      'PENDING → CONFIRMED | REJECTED; CONFIRMED → PREPARING; PREPARING → READY. Rechazar ' +
      'devuelve el inventario una sola vez y libera la entrega (D-6).',
  })
  @ApiOkResponse({ type: RestaurantOrderDetailDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro restaurante)' })
  @ApiConflictResponse({ description: 'ORDER_INVALID_TRANSITION u ORDER_CONCURRENT_UPDATE' })
  async transition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
    @Body() dto: RestaurantTransitionDto,
  ): Promise<RestaurantOrderDetailDto> {
    const restaurantId = await this.ownership.restaurantIdOf(user.id)
    await this.transitions.transition(id, dto.to, user, { restaurantId })
    return this.orders.detailForRestaurant(restaurantId, id)
  }
}
