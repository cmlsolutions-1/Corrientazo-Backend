import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../common/auth/auth.decorators.js'
import { checkoutIdPipe } from './admin/payment-admin.controller.js'
import { SimulatedPaymentDto, SimulatePaymentDto } from './dto/payment.dto.js'
import { PaymentSimulatorService } from './payment-simulator.service.js'

@ApiTags('desarrollo: pagos simulados')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo CUSTOMER (sus compras) o SUPERADMIN' })
@Roles('CUSTOMER', 'SUPERADMIN')
@Controller('dev/payments')
export class PaymentSimulatorController {
  constructor(private readonly simulator: PaymentSimulatorService) {}

  @Post('checkouts/:checkoutId/events')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Simular el resultado del pago (solo PAYMENT_GATEWAY=fake)',
    description:
      'Arma un evento transaction.updated firmado como Wompi y lo procesa por el mismo camino ' +
      'que POST /webhooks/wompi. Con PAYMENT_GATEWAY=wompi responde 404.',
  })
  @ApiOkResponse({ type: SimulatedPaymentDto })
  @ApiNotFoundResponse({ description: 'CHECKOUT_NOT_FOUND o NOT_FOUND (simulador apagado)' })
  simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('checkoutId', checkoutIdPipe) checkoutId: string,
    @Body() dto: SimulatePaymentDto,
  ): Promise<SimulatedPaymentDto> {
    return this.simulator.simulate(user, checkoutId, dto.status)
  }
}
