import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { isUUID } from 'class-validator'
import type { Response } from 'express'
import { RateLimit } from '../../../common/rate-limit/rate-limit.decorator.js'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { CheckoutPaymentsService } from '../../payments/checkout-payments.service.js'
import { CheckoutPaymentDto } from '../../payments/dto/payment.dto.js'
import { PaymentsErrors } from '../../payments/payments.errors.js'
import { CheckoutResultDto, CreateCheckoutDto } from '../dto/checkout.dto.js'
import { OrderingErrors } from '../ordering.errors.js'
import { CheckoutService } from './checkout.service.js'

export const checkoutIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => OrderingErrors.checkoutNotFound(),
})

@ApiTags('cliente: checkout')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@Roles('CUSTOMER')
@Controller('checkouts')
export class CheckoutController {
  constructor(
    private readonly checkouts: CheckoutService,
    private readonly payments: CheckoutPaymentsService,
  ) {}

  @RateLimit('sensitive')
  @Post()
  @ApiOperation({
    summary: 'Confirma el carrito: un pedido por restaurante',
    description:
      'Revalida todo con las reglas de GET /cart/quote, recalcula precios, comisiones y ' +
      'descuentos de Corrientazo en el servidor, descuenta el inventario y vacía el carrito, ' +
      'en una sola transacción. Repetir la misma Idempotency-Key devuelve el mismo checkout ' +
      '(200) sin crear nada. La respuesta trae el cobro único de la compra (payment.session: ' +
      'los datos firmados para abrir el widget o el checkout web de Wompi).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID generado por el cliente para este intento de compra',
  })
  @ApiCreatedResponse({ type: CheckoutResultDto, description: 'Checkout creado' })
  @ApiOkResponse({ type: CheckoutResultDto, description: 'Repetición con la misma clave' })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR o IDEMPOTENCY_KEY_REQUIRED' })
  @ApiNotFoundResponse({ description: 'ADDRESS_NOT_FOUND (también si es de otro cliente)' })
  @ApiConflictResponse({
    description:
      'PRICES_CHANGED (el carrito quedó con los precios nuevos), INSUFFICIENT_STOCK o ' +
      'IDEMPOTENCY_KEY_REUSED',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'CHECKOUT_BLOCKED (details.blockers, como la cotización) o PAYMENT_METHOD_UNAVAILABLE',
  })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateCheckoutDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CheckoutResultDto> {
    if (!idempotencyKey || !isUUID(idempotencyKey)) throw OrderingErrors.idempotencyKeyRequired()
    const { checkout, replayed } = await this.checkouts.checkout(user.id, idempotencyKey, dto)
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED)
    return checkout
  }

  @RateLimit('sensitive')
  @Post(':checkoutId/payment-attempts')
  @ApiOperation({
    summary: 'Reintentar el pago de una compra rechazada (D-16)',
    description:
      'Abre otro intento de cobro con una referencia nueva (payment.transactionId y session ' +
      'cambian) por el mismo total, sin crear pedidos. Solo si el intento vigente fue rechazado, ' +
      'anulado o con error, dentro del plazo de la compra (expiresAt) y con todos sus pedidos ' +
      'vivos. Repetir la misma Idempotency-Key devuelve el mismo intento (200). Vencido el plazo, ' +
      'hay que hacer una compra nueva.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID generado por el cliente para este intento de pago',
  })
  @ApiCreatedResponse({ type: CheckoutPaymentDto, description: 'Intento creado' })
  @ApiOkResponse({ type: CheckoutPaymentDto, description: 'Repetición con la misma clave' })
  @ApiBadRequestResponse({ description: 'IDEMPOTENCY_KEY_REQUIRED' })
  @ApiNotFoundResponse({ description: 'CHECKOUT_NOT_FOUND o PAYMENT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'PAYMENT_ALREADY_APPROVED, PAYMENT_STILL_PENDING, PAYMENT_EXPIRED, ' +
      'PAYMENT_RETRY_ORDERS_CLOSED o IDEMPOTENCY_KEY_REUSED',
  })
  async retryPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('checkoutId', checkoutIdPipe) checkoutId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CheckoutPaymentDto> {
    if (!idempotencyKey || !isUUID(idempotencyKey)) throw PaymentsErrors.idempotencyKeyRequired()
    const { payment, replayed } = await this.payments.retry(user.id, checkoutId, idempotencyKey)
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED)
    return payment
  }

  @Get(':checkoutId')
  @ApiOperation({
    summary: 'Una compra propia con el estado de su cobro',
    description:
      'Para retomar el pago o consultar si ya se aprobó. La compra de otro cliente es 404.',
  })
  @ApiOkResponse({ type: CheckoutResultDto })
  @ApiNotFoundResponse({ description: 'CHECKOUT_NOT_FOUND' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('checkoutId', checkoutIdPipe) checkoutId: string,
  ): Promise<CheckoutResultDto> {
    return this.checkouts.loadForCustomer(user.id, checkoutId)
  }
}
