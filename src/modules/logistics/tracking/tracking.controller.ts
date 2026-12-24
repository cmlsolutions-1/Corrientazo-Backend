import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import { CourierLocationDto } from '../dto/courier.dto.js'
import { TrackingService } from './tracking.service.js'

export const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => OrderingErrors.orderNotFound(),
})

@ApiTags('cliente: pedidos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@Roles('CUSTOMER')
@Controller('orders')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get(':id/courier-location')
  @ApiOperation({
    summary: 'Posición del domiciliario de mi pedido',
    description: 'Solo mientras va EN_CAMINO y si tiene 15 minutos o menos (sondeo cada 60 s).',
  })
  @ApiOkResponse({ type: CourierLocationDto })
  @ApiNotFoundResponse({
    description: 'ORDER_NOT_FOUND (también si es de otro cliente) o COURIER_LOCATION_UNAVAILABLE',
  })
  courierLocation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
  ): Promise<CourierLocationDto> {
    return this.tracking.courierLocation(user.id, id)
  }
}
