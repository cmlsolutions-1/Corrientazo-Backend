import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common'
import {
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
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { CustomerOrderDetailDto, CustomerOrderPageDto } from '../dto/order.dto.js'
import { OrderingErrors } from '../ordering.errors.js'
import { OrderTransitionsService } from './order-transitions.service.js'
import { OrdersService } from './orders.service.js'

export const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => OrderingErrors.orderNotFound(),
})

@ApiTags('cliente: pedidos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@Roles('CUSTOMER')
@Controller('orders')
export class CustomerOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly transitions: OrderTransitionsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Mis pedidos, del más reciente' })
  @ApiOkResponse({ type: CustomerOrderPageDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQueryDto,
  ): Promise<CustomerOrderPageDto> {
    return this.orders.listForCustomer(user.id, page)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detalle de mi pedido, con su historial',
    description:
      'Incluye la entrega y el QR de entrega (`delivery.deliveryQr`) solo mientras el pedido va ' +
      'EN_CAMINO. Es el único rol que lo recibe.',
  })
  @ApiOkResponse({ type: CustomerOrderDetailDto })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro cliente)' })
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
  ): Promise<CustomerOrderDetailDto> {
    return this.orders.detailForCustomer(user.id, id)
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancela mi pedido mientras está pendiente de aceptación',
    description: 'Devuelve el inventario una sola vez y libera la entrega (D-6).',
  })
  @ApiOkResponse({ type: CustomerOrderDetailDto })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro cliente)' })
  @ApiConflictResponse({ description: 'ORDER_INVALID_TRANSITION u ORDER_CONCURRENT_UPDATE' })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
  ): Promise<CustomerOrderDetailDto> {
    await this.transitions.transition(id, 'CANCELLED', user, { customerId: user.id })
    return this.orders.detailForCustomer(user.id, id)
  }
}
