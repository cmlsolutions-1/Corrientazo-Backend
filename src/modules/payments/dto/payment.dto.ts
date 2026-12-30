import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { trim } from '../../catalog/dto/common.dto.js'
import { ORDER_STATUSES, type OrderStatus } from '../../ordering/entities/customer-order.entity.js'
import {
  ORDER_PAYMENT_STATUSES,
  type OrderPaymentStatus,
} from '../entities/order-payment.entity.js'
import {
  TRANSACTION_STATUSES,
  type TransactionStatus,
} from '../entities/payment-transaction.entity.js'
import { PROVIDER_PAYMENT_STATUSES, type ProviderPaymentStatus } from '../payment-state.js'

// ---- Cliente ----

/** Campos para abrir el widget o el checkout web de Wompi (D-2: el frontend elige). */
export class ChargeSessionDto {
  @ApiProperty({ example: 'pub_test_…' }) publicKey: string
  @ApiProperty({ format: 'uuid', description: 'Referencia del comercio (id del cobro)' })
  reference: string
  @ApiProperty({ example: '3360000', description: 'Total en centavos (COP × 100)' })
  amountInCents: string
  @ApiProperty({ example: 'COP' }) currency: string
  @ApiProperty({ description: 'signature:integrity (SHA-256)' }) integritySignature: string
  @ApiProperty({ example: 'https://checkout.wompi.co/p/' }) webCheckoutUrl: string
}

/**
 * El cobro de la compra: el intento vigente (el aprobado o, si no hay, el más reciente; D-16).
 * `transactionId` es la referencia de ese intento y cambia con cada reintento.
 */
export class CheckoutPaymentDto {
  @ApiProperty({ format: 'uuid', description: 'Referencia del intento vigente' })
  transactionId: string
  @ApiProperty({ enum: TRANSACTION_STATUSES }) status: TransactionStatus
  @ApiProperty({
    description:
      'true = pasó el plazo de la compra sin pago aprobado (o el intento ya se marcó VOIDED por ' +
      'expiración); los pedidos se cancelan (D-12)',
  })
  expired: boolean
  @ApiProperty({ example: '33600', description: 'Total de la compra en COP' }) amount: string
  @ApiProperty({ example: 'COP' }) currency: string
  @ApiProperty({ example: 'WOMPI' }) gateway: string
  @ApiProperty({
    format: 'date-time',
    description: 'Plazo para pagar: PAYMENT_PENDING_TTL desde la compra (no desde cada intento)',
  })
  expiresAt: string
  @ApiProperty({ example: 1, description: 'Intentos de pago de la compra' })
  attempts: number
  @ApiProperty({
    description:
      'true = se puede abrir otro intento con POST /checkouts/:id/payment-attempts (el vigente ' +
      'fue rechazado, anulado o con error, dentro del plazo y con todos los pedidos vivos)',
  })
  retryAllowed: boolean
  @ApiProperty({
    type: ChargeSessionDto,
    nullable: true,
    description: 'Solo mientras el intento vigente está PENDING y dentro del plazo',
  })
  session: ChargeSessionDto | null
}

/** Estado del cobro de un pedido para el restaurante (D-15): sin montos ni referencias. */
export class ProviderOrderPaymentDto {
  @ApiProperty({ enum: PROVIDER_PAYMENT_STATUSES }) status: ProviderPaymentStatus
  @ApiProperty({ example: 'Esperando pago' }) label: string
}

/** Estado de cobro de un pedido por concepto (`foodPaymentStatus` / `deliveryPaymentStatus`). */
export class OrderPaymentStatusDto {
  @ApiProperty({ enum: ORDER_PAYMENT_STATUSES }) food: OrderPaymentStatus
  @ApiProperty({ enum: ORDER_PAYMENT_STATUSES }) delivery: OrderPaymentStatus
}

// ---- Administración ----

const REFERENCE_RULES = {
  message: 'La referencia admite letras, números y signos, sin espacios.',
}

class ReferenceDto {
  @ApiProperty({ maxLength: 120, example: '1234-1610641025-49201' })
  @Transform(trim)
  @IsString({ message: 'Escribe la referencia de Wompi.' })
  @IsNotEmpty({ message: 'Escribe la referencia de Wompi.' })
  @MaxLength(120, { message: 'La referencia admite máximo 120 caracteres.' })
  @Matches(/^[\x21-\x7E]+$/, REFERENCE_RULES)
  reference: string
}

/** Recaudo corroborado en el dashboard de Wompi (por compra, inconsistencia 46). */
export class RegisterCollectionDto extends ReferenceDto {}

/** Reembolso ejecutado fuera del sistema (dashboard de Wompi o transferencia). */
export class ExecuteRefundDto extends ReferenceDto {}

export class PersonRefDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
}

export class PayerDto extends PersonRefDto {
  @ApiProperty() email: string
}

export class AdminChargeOrderDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() orderNumber: string
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus
  @ApiProperty() restaurantName: string
  @ApiProperty({ example: '16800' }) total: string
}

export class AdminChargeDto {
  @ApiProperty({ format: 'uuid' }) transactionId: string
  @ApiProperty({ format: 'uuid' }) checkoutId: string
  @ApiProperty({ enum: TRANSACTION_STATUSES }) status: TransactionStatus
  @ApiProperty() expired: boolean
  @ApiProperty({ type: String, nullable: true }) statusDetail: string | null
  @ApiProperty({ example: '33600' }) amount: string
  @ApiProperty({ example: 'COP' }) currency: string
  @ApiProperty({ example: 'WOMPI' }) gateway: string
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Id en la pasarela o referencia manual',
  })
  gatewayReference: string | null
  @ApiProperty({ type: PersonRefDto, nullable: true, description: 'null = webhook' })
  confirmedBy: PersonRefDto | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt: string | null
  @ApiProperty({ type: PayerDto }) customer: PayerDto
  @ApiProperty({ type: AdminChargeOrderDto, isArray: true }) orders: AdminChargeOrderDto[]
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class AdminChargePageDto {
  @ApiProperty({ type: AdminChargeDto, isArray: true }) items: AdminChargeDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export const REFUND_FILTERS = ['PENDING', 'EXECUTED'] as const
export type RefundFilter = (typeof REFUND_FILTERS)[number]

export class RefundsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: REFUND_FILTERS, default: 'PENDING' })
  @IsOptional()
  @IsIn(REFUND_FILTERS, { message: 'status debe ser PENDING o EXECUTED.' })
  status?: RefundFilter
}

export const REFUND_REASONS = ['ORDER_RELEASED', 'DUPLICATE_CHARGE'] as const
export type RefundReason = (typeof REFUND_REASONS)[number]

export class AdminRefundDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ format: 'uuid' }) checkoutId: string
  @ApiProperty({
    enum: REFUND_REASONS,
    description:
      'ORDER_RELEASED: pedido rechazado o cancelado ya pagado; DUPLICATE_CHARGE: un segundo ' +
      'intento aprobado de la misma compra (se reembolsa entero, sin pedido)',
  })
  reason: RefundReason
  @ApiProperty({
    type: AdminChargeOrderDto,
    nullable: true,
    description: 'null con DUPLICATE_CHARGE',
  })
  order: AdminChargeOrderDto | null
  @ApiProperty({ type: PayerDto }) customer: PayerDto
  @ApiProperty({ example: '16800' }) amount: string
  @ApiProperty({ example: 'COP' }) currency: string
  @ApiProperty({ enum: TRANSACTION_STATUSES, description: 'PENDING = por ejecutar' })
  status: TransactionStatus
  @ApiProperty({ type: String, nullable: true }) gatewayReference: string | null
  @ApiProperty({ type: PersonRefDto, nullable: true }) executedBy: PersonRefDto | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  executedAt: string | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class AdminRefundPageDto {
  @ApiProperty({ type: AdminRefundDto, isArray: true }) items: AdminRefundDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

// ---- Webhook y simulador ----

export const WEBHOOK_OUTCOMES = ['APPLIED', 'DUPLICATE', 'IGNORED', 'REJECTED'] as const
export type WebhookOutcome = (typeof WEBHOOK_OUTCOMES)[number]

export class WebhookAckDto {
  @ApiProperty({
    enum: WEBHOOK_OUTCOMES,
    description:
      'APPLIED: cambió el cobro; DUPLICATE: ya estaba así; IGNORED: transición inválida, ' +
      'referencia desconocida u otro tipo de evento; REJECTED: monto o moneda no coinciden',
  })
  outcome: WebhookOutcome
}

export const SIMULATED_STATUSES = ['APPROVED', 'DECLINED', 'VOIDED', 'ERROR'] as const
export type SimulatedStatus = (typeof SIMULATED_STATUSES)[number]

export class SimulatePaymentDto {
  @ApiProperty({ enum: SIMULATED_STATUSES })
  @IsIn(SIMULATED_STATUSES, { message: 'status debe ser APPROVED, DECLINED, VOIDED o ERROR.' })
  status: SimulatedStatus
}

export class SimulatedPaymentDto extends WebhookAckDto {
  @ApiProperty({ example: 'fake-1798155900-1', description: 'Id simulado en la pasarela' })
  gatewayTransactionId: string
}
