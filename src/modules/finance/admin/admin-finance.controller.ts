import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  type PipeTransform,
  Patch,
  Post,
  Put,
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
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  CommissionRuleDto,
  CommissionRulePageDto,
  CommissionRulesQueryDto,
  CreateCommissionRuleDto,
  CreateDeliveryFeeTierDto,
  CreatePlatformPromotionDto,
  DeliveryFeeTierDto,
  DeliveryFeeTierPageDto,
  DeliveryFeeTiersQueryDto,
  PlatformPromotionDto,
  PlatformPromotionPageDto,
  UpdateDeliveryFeeTierDto,
  UpdatePlatformPromotionDto,
} from '../dto/finance-config.dto.js'
import {
  OrderSettlementDto,
  OrderSettlementPageDto,
  PayoutAccountDto,
  PayoutsQueryDto,
  RecordPayoutDto,
  SetPayoutAccountDto,
} from '../dto/payout.dto.js'
import { AdminMetricsDto } from '../dto/provider-finance.dto.js'
import type { BeneficiaryType } from '../entities/provider-payout.entity.js'
import { FinanceErrors } from '../finance.errors.js'
import { PayoutAccountsService } from '../payouts/payout-accounts.service.js'
import { PayoutService } from '../payouts/payout.service.js'
import { FinanceReportsService } from '../reports/finance-reports.service.js'
import { FinanceConfigService } from './finance-config.service.js'
import { PlatformPromotionsService } from './platform-promotions.service.js'

const uuid = (error: () => Error) => new ParseUUIDPipe({ exceptionFactory: error })
export const orderIdPipe = uuid(() => FinanceErrors.orderNotFound())
export const restaurantIdPipe = uuid(() => FinanceErrors.restaurantNotFound())
export const courierIdPipe = uuid(() => FinanceErrors.courierNotFound())
export const feeTierIdPipe = uuid(() => FinanceErrors.feeTierNotFound())
export const promotionIdPipe = uuid(() => FinanceErrors.promotionNotFound())
const optionalRestaurantPipe = new ParseUUIDPipe({
  optional: true,
  exceptionFactory: () =>
    new DomainException(
      'VALIDATION_ERROR',
      'restaurantId debe ser un identificador válido.',
      HttpStatus.BAD_REQUEST,
    ),
})

/** `restaurant` | `courier` en la ruta → tipo de beneficiario. */
export const beneficiaryPipe: PipeTransform<string, BeneficiaryType> = {
  transform(value: string): BeneficiaryType {
    if (value === 'restaurant') return 'RESTAURANT'
    if (value === 'courier') return 'COURIER'
    throw new DomainException(
      'VALIDATION_ERROR',
      'El beneficiario debe ser restaurant o courier.',
      HttpStatus.BAD_REQUEST,
    )
  },
}

@ApiTags('admin: finanzas')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminFinanceController {
  constructor(
    private readonly config: FinanceConfigService,
    private readonly promotions: PlatformPromotionsService,
    private readonly payouts: PayoutService,
    private readonly accounts: PayoutAccountsService,
    private readonly reports: FinanceReportsService,
  ) {}

  // ---- Métricas ----

  @Get('metrics')
  @ApiOperation({ summary: 'Resumen de plataforma: pedidos activos, ingreso y cierres' })
  @ApiQuery({ name: 'restaurantId', required: false, type: String, format: 'uuid' })
  @ApiOkResponse({ type: AdminMetricsDto })
  metrics(
    @Query('restaurantId', optionalRestaurantPipe) restaurantId?: string,
  ): Promise<AdminMetricsDto> {
    return this.reports.adminMetrics(restaurantId)
  }

  // ---- Comisiones por defecto ----

  @Get('commission-rules')
  @ApiOperation({ summary: 'Historial de comisiones por defecto (la vigente, marcada)' })
  @ApiOkResponse({ type: CommissionRulePageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  listRules(@Query() query: CommissionRulesQueryDto): Promise<CommissionRulePageDto> {
    return this.config.listRules(query)
  }

  @Post('commission-rules')
  @ApiOperation({
    summary: 'Nueva comisión por defecto, general o de una ciudad',
    description:
      'Solo inserción: rige desde ahora y sustituye a la vigente de su alcance. Se copia a los ' +
      'proveedores que se creen después; los existentes y sus pedidos no cambian (ADR-14).',
  })
  @ApiCreatedResponse({ type: CommissionRuleDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'COMMISSION_RULE_DUPLICATE' })
  @ApiUnprocessableEntityResponse({ description: 'CITY_NOT_FOUND' })
  createRule(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommissionRuleDto,
  ): Promise<CommissionRuleDto> {
    return this.config.createRule(dto, user.id)
  }

  // ---- Tramos de domicilio ----

  @Get('delivery-fee-tiers')
  @ApiOperation({ summary: 'Tramos de distancia y tarifa (generales o de una ciudad)' })
  @ApiOkResponse({ type: DeliveryFeeTierPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  listTiers(@Query() query: DeliveryFeeTiersQueryDto): Promise<DeliveryFeeTierPageDto> {
    return this.config.listTiers(query)
  }

  @Post('delivery-fee-tiers')
  @ApiOperation({ summary: 'Agregar un tramo (límite positivo y único, tarifa entera ≥ 0)' })
  @ApiCreatedResponse({ type: DeliveryFeeTierDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'FEE_TIER_DUPLICATE' })
  @ApiUnprocessableEntityResponse({ description: 'CITY_NOT_FOUND' })
  createTier(@Body() dto: CreateDeliveryFeeTierDto): Promise<DeliveryFeeTierDto> {
    return this.config.createTier(dto)
  }

  @Patch('delivery-fee-tiers/:id')
  @ApiOperation({ summary: 'Editar un tramo; aplica a pedidos nuevos' })
  @ApiOkResponse({ type: DeliveryFeeTierDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'FEE_TIER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'FEE_TIER_DUPLICATE' })
  updateTier(
    @Param('id', feeTierIdPipe) id: string,
    @Body() dto: UpdateDeliveryFeeTierDto,
  ): Promise<DeliveryFeeTierDto> {
    return this.config.updateTier(id, dto)
  }

  @Delete('delivery-fee-tiers/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Quitar un tramo (la tabla general no puede quedar vacía)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'FEE_TIER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'LAST_FEE_TIER' })
  deleteTier(@Param('id', feeTierIdPipe) id: string): Promise<void> {
    return this.config.deleteTier(id)
  }

  // ---- Promociones de Corrientazo ----

  @Get('platform-promotions')
  @ApiOperation({ summary: 'Promociones de Corrientazo' })
  @ApiOkResponse({ type: PlatformPromotionPageDto })
  listPromotions(@Query() page: PageQueryDto): Promise<PlatformPromotionPageDto> {
    return this.promotions.list(page)
  }

  @Post('platform-promotions')
  @ApiOperation({
    summary: 'Crear una promoción de Corrientazo',
    description: 'Aplica a pedidos nuevos durante su vigencia (fecha de compra, D-10).',
  })
  @ApiCreatedResponse({ type: PlatformPromotionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  createPromotion(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePlatformPromotionDto,
  ): Promise<PlatformPromotionDto> {
    return this.promotions.create(dto, user.id)
  }

  @Patch('platform-promotions/:id')
  @ApiOperation({ summary: 'Editar, pausar o activar una promoción de Corrientazo' })
  @ApiOkResponse({ type: PlatformPromotionDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'PLATFORM_PROMOTION_NOT_FOUND' })
  updatePromotion(
    @Param('id', promotionIdPipe) id: string,
    @Body() dto: UpdatePlatformPromotionDto,
  ): Promise<PlatformPromotionDto> {
    return this.promotions.update(id, dto)
  }

  // ---- Cuentas vinculadas ----

  @Get('restaurants/:id/payout-account')
  @ApiOperation({ summary: 'Cuenta vinculada activa del restaurante' })
  @ApiOkResponse({ type: PayoutAccountDto })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND o PAYOUT_ACCOUNT_NOT_FOUND' })
  restaurantAccount(@Param('id', restaurantIdPipe) id: string): Promise<PayoutAccountDto> {
    return this.accounts.current('RESTAURANT', id)
  }

  @Put('restaurants/:id/payout-account')
  @ApiOperation({
    summary: 'Vincular la cuenta del restaurante (beneficiario Wompi + cuenta enmascarada)',
    description: 'Desactiva la anterior. Nunca el número completo: sin • o * es 400.',
  })
  @ApiOkResponse({ type: PayoutAccountDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND' })
  setRestaurantAccount(
    @Param('id', restaurantIdPipe) id: string,
    @Body() dto: SetPayoutAccountDto,
  ): Promise<PayoutAccountDto> {
    return this.accounts.replace('RESTAURANT', id, dto)
  }

  @Get('couriers/:id/payout-account')
  @ApiOperation({ summary: 'Cuenta vinculada activa del domiciliario' })
  @ApiOkResponse({ type: PayoutAccountDto })
  @ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND o PAYOUT_ACCOUNT_NOT_FOUND' })
  courierAccount(@Param('id', courierIdPipe) id: string): Promise<PayoutAccountDto> {
    return this.accounts.current('COURIER', id)
  }

  @Put('couriers/:id/payout-account')
  @ApiOperation({
    summary: 'Vincular la cuenta del domiciliario (beneficiario Wompi + cuenta enmascarada)',
    description: 'Desactiva la anterior. Nunca el número completo: sin • o * es 400.',
  })
  @ApiOkResponse({ type: PayoutAccountDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND' })
  setCourierAccount(
    @Param('id', courierIdPipe) id: string,
    @Body() dto: SetPayoutAccountDto,
  ): Promise<PayoutAccountDto> {
    return this.accounts.replace('COURIER', id, dto)
  }

  // ---- Liquidaciones ----

  @Get('payouts')
  @ApiOperation({
    summary: 'Pedidos entregados con su liquidación por proveedor y el desglose',
    description: 'Cada proveedor: BLOCKED (con el motivo), READY, AUTHORIZED o PAID.',
  })
  @ApiOkResponse({ type: OrderSettlementPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  listPayouts(@Query() query: PayoutsQueryDto): Promise<OrderSettlementPageDto> {
    return this.payouts.list(query)
  }

  @Get('orders/:id/payouts')
  @ApiOperation({ summary: 'Liquidación de un pedido' })
  @ApiOkResponse({ type: OrderSettlementDto })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  orderPayouts(@Param('id', orderIdPipe) id: string): Promise<OrderSettlementDto> {
    return this.payouts.detail(id)
  }

  @Post('orders/:id/delivery-review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Corroborar la entrega (DELIVERY_REVIEWED)',
    description: 'Solo pedidos DELIVERED con la recogida y la entrega verificadas con QR; una vez.',
  })
  @ApiOkResponse({ type: OrderSettlementDto })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'DELIVERY_NOT_REVIEWABLE o DELIVERY_ALREADY_REVIEWED' })
  reviewDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
  ): Promise<OrderSettlementDto> {
    return this.payouts.reviewDelivery(id, user.id)
  }

  @Post('orders/:id/payouts/:beneficiary/authorize')
  @ApiOperation({
    summary: 'Autorizar el pago a un proveedor (PAYOUT_AUTHORIZED)',
    description:
      'Copia la cuenta vinculada, el neto y la comisión del pedido. No mueve dinero: el pago se ' +
      'prepara en "Pagos a terceros" de Wompi.',
  })
  @ApiParam({ name: 'beneficiary', enum: ['restaurant', 'courier'] })
  @ApiCreatedResponse({ type: OrderSettlementDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'PAYOUT_NOT_READY (details.reason), PAYOUT_ALREADY_AUTHORIZED o PAYOUT_ALREADY_PAID',
  })
  authorize(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
    @Param('beneficiary', beneficiaryPipe) beneficiary: BeneficiaryType,
  ): Promise<OrderSettlementDto> {
    return this.payouts.authorize(id, beneficiary, user.id)
  }

  @Post('orders/:id/payouts/:beneficiary/paid')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registrar el pago hecho en Wompi (PAYOUT_PAID)',
    description: 'La referencia no puede repetirse (sin distinguir mayúsculas).',
  })
  @ApiParam({ name: 'beneficiary', enum: ['restaurant', 'courier'] })
  @ApiOkResponse({ type: OrderSettlementDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'PAYOUT_NOT_AUTHORIZED, PAYOUT_ALREADY_PAID o PAYOUT_REFERENCE_TAKEN',
  })
  recordPaid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
    @Param('beneficiary', beneficiaryPipe) beneficiary: BeneficiaryType,
    @Body() dto: RecordPayoutDto,
  ): Promise<OrderSettlementDto> {
    return this.payouts.recordPaid(id, beneficiary, dto.wompiReference, user.id)
  }
}
