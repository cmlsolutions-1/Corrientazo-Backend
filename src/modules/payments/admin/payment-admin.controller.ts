import {
  Body,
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
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  AdminChargeDto,
  AdminChargePageDto,
  AdminRefundDto,
  AdminRefundPageDto,
  ExecuteRefundDto,
  RefundsQueryDto,
  RegisterCollectionDto,
} from '../dto/payment.dto.js'
import { PaymentsErrors } from '../payments.errors.js'
import { PaymentAdminService } from './payment-admin.service.js'

const uuid = (error: () => Error) => new ParseUUIDPipe({ exceptionFactory: error })
export const checkoutIdPipe = uuid(() => PaymentsErrors.checkoutNotFound())
export const refundIdPipe = uuid(() => PaymentsErrors.refundNotFound())

@ApiTags('admin: pagos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin')
export class PaymentAdminController {
  constructor(private readonly payments: PaymentAdminService) {}

  @Get('checkouts/pending-collection')
  @ApiOperation({
    summary: 'Compras por corroborar',
    description:
      'Cobros sin aprobar (PENDING, DECLINED, ERROR o expirados), del más viejo al más reciente, ' +
      'con el pagador y los pedidos de la compra.',
  })
  @ApiOkResponse({ type: AdminChargePageDto })
  pendingCollections(@Query() page: PageQueryDto): Promise<AdminChargePageDto> {
    return this.payments.pendingCollections(page)
  }

  @Get('checkouts/:checkoutId/payment')
  @ApiOperation({ summary: 'Cobro de una compra' })
  @ApiOkResponse({ type: AdminChargeDto })
  @ApiNotFoundResponse({ description: 'CHECKOUT_NOT_FOUND o PAYMENT_NOT_FOUND' })
  charge(@Param('checkoutId', checkoutIdPipe) checkoutId: string): Promise<AdminChargeDto> {
    return this.payments.charge(checkoutId)
  }

  @Post('checkouts/:checkoutId/collection')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registrar el recaudo corroborado en Wompi (por compra)',
    description:
      'Aprueba el cobro de la compra y los pagos de todos sus pedidos (inconsistencia 46). La ' +
      'referencia es única sin distinguir mayúsculas. Un webhook posterior del mismo cobro no ' +
      'duplica nada. Si un pedido ya estaba rechazado o cancelado, queda con un reembolso pendiente.',
  })
  @ApiOkResponse({ type: AdminChargeDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'CHECKOUT_NOT_FOUND o PAYMENT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'PAYMENT_ALREADY_COLLECTED o PAYMENT_REFERENCE_TAKEN' })
  collect(
    @CurrentUser() user: AuthenticatedUser,
    @Param('checkoutId', checkoutIdPipe) checkoutId: string,
    @Body() dto: RegisterCollectionDto,
  ): Promise<AdminChargeDto> {
    return this.payments.collect(checkoutId, dto.reference, user.id)
  }

  @Get('refunds')
  @ApiOperation({ summary: 'Reembolsos (pendientes por defecto)' })
  @ApiOkResponse({ type: AdminRefundPageDto })
  refunds(@Query() query: RefundsQueryDto): Promise<AdminRefundPageDto> {
    return this.payments.refunds(query)
  }

  @Post('refunds/:refundId/execution')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registrar un reembolso ya ejecutado',
    description:
      'El reembolso se hace fuera del sistema (no se llama a la API de la pasarela). Registra la ' +
      'referencia y pasa los pagos del pedido a REFUNDED.',
  })
  @ApiOkResponse({ type: AdminRefundDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'REFUND_NOT_FOUND' })
  @ApiConflictResponse({ description: 'REFUND_NOT_PENDING o PAYMENT_REFERENCE_TAKEN' })
  executeRefund(
    @CurrentUser() user: AuthenticatedUser,
    @Param('refundId', refundIdPipe) refundId: string,
    @Body() dto: ExecuteRefundDto,
  ): Promise<AdminRefundDto> {
    return this.payments.executeRefund(refundId, dto.reference, user.id)
  }
}
