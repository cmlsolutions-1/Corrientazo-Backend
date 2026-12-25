import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { trim } from '../../catalog/dto/common.dto.js'
import { BENEFICIARY_TYPES, type BeneficiaryType } from '../entities/provider-payout.entity.js'
import type { PayoutBlockCode } from '../payouts/payout-rules.js'

const REFERENCE_MESSAGE = 'Ingresa una referencia de pago Wompi válida y no utilizada.'
const ACCOUNT_MESSAGE = 'Completa ambos datos de la cuenta vinculada.'

// ---- Cuenta vinculada ----

export class PayoutAccountDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Doña María · DEMO' }) beneficiaryLabel: string
  @ApiProperty({ example: 'Cuenta demo ••••1234' }) destinationMasked: string
  @ApiProperty() active: boolean
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

/**
 * Beneficiario de "Pagos a terceros" de Wompi y su cuenta con los dígitos ocultos. Nunca el número
 * completo: sin `•` o `*`, o con más de cuatro dígitos visibles, es 400.
 */
export class SetPayoutAccountDto {
  @ApiProperty({ example: 'Doña María · DEMO', maxLength: 120 })
  @Transform(trim)
  @IsString({ message: ACCOUNT_MESSAGE })
  @MinLength(1, { message: ACCOUNT_MESSAGE })
  @MaxLength(120, { message: 'El beneficiario admite máximo 120 caracteres.' })
  beneficiaryLabel: string

  @ApiProperty({ example: 'Bancolombia ••••1234', maxLength: 60 })
  @Transform(trim)
  @IsString({ message: ACCOUNT_MESSAGE })
  @MinLength(1, { message: ACCOUNT_MESSAGE })
  @MaxLength(60, { message: 'La cuenta admite máximo 60 caracteres.' })
  destinationMasked: string
}

// ---- Liquidaciones ----

export const PAYOUT_STATES = ['BLOCKED', 'READY', 'AUTHORIZED', 'PAID'] as const
export type PayoutState = (typeof PAYOUT_STATES)[number]

export class ProviderPayoutDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() beneficiaryLabel: string
  @ApiProperty() destinationMasked: string
  @ApiProperty({ example: '35400' }) amount: string
  @ApiProperty({ example: '15.00' }) commissionPct: string
  @ApiProperty({ example: '5400' }) commissionAmount: string
  @ApiProperty({ format: 'date-time' }) authorizedAt: string
  @ApiProperty({ type: String, nullable: true }) wompiReference: string | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) paidAt: string | null
}

/** Liquidación de un proveedor en un pedido: desglose, estado y motivo si está bloqueada. */
export class BeneficiarySettlementDto {
  @ApiProperty({ enum: BENEFICIARY_TYPES }) beneficiary: BeneficiaryType
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) providerId: string | null
  @ApiProperty({ type: String, nullable: true }) providerName: string | null
  @ApiProperty({ example: '30000', description: 'Subtotal de comida o tarifa de domicilio' })
  gross: string
  @ApiProperty({ example: '15.00' }) commissionPct: string
  @ApiProperty({ example: '4500' }) commission: string
  @ApiProperty({ example: '25500' }) net: string
  @ApiProperty({ enum: PAYOUT_STATES }) state: PayoutState
  @ApiProperty({ type: String, nullable: true, description: 'Motivo si state = BLOCKED' })
  blockedReason: PayoutBlockCode | null
  @ApiProperty({ type: String, nullable: true }) blockedMessage: string | null
  @ApiProperty({ type: ProviderPayoutDto, nullable: true }) payout: ProviderPayoutDto | null
}

export class OrderSettlementDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty({ format: 'date-time' }) createdAt: string
  @ApiProperty({ example: '33600' }) total: string
  @ApiProperty({ example: '400', description: 'Descuentos de Corrientazo (comida + domicilio)' })
  platformDiscount: string
  @ApiProperty({ example: '4900', description: 'Comisiones menos descuentos de Corrientazo' })
  platformNet: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) deliveryReviewedAt:
    string | null
  @ApiProperty({ description: 'Cobro de comida y domicilio aprobados' }) collectionApproved: boolean
  @ApiProperty({ type: BeneficiarySettlementDto }) restaurant: BeneficiarySettlementDto
  @ApiProperty({ type: BeneficiarySettlementDto }) courier: BeneficiarySettlementDto
}

export class OrderSettlementPageDto {
  @ApiProperty({ type: OrderSettlementDto, isArray: true }) items: OrderSettlementDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export const PAYOUT_LIST_FILTERS = ['PENDING', 'PAID'] as const
export type PayoutListFilter = (typeof PAYOUT_LIST_FILTERS)[number]

export class PayoutsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: PAYOUT_LIST_FILTERS,
    description: 'PENDING = algún proveedor sin pago registrado; PAID = ambos pagados',
  })
  @IsOptional()
  @IsIn(PAYOUT_LIST_FILTERS, { message: 'status debe ser PENDING o PAID.' })
  status?: PayoutListFilter
}

export class RecordPayoutDto {
  @ApiProperty({ example: 'WOMPI-PAGO-0001', minLength: 4, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: REFERENCE_MESSAGE })
  @MinLength(4, { message: REFERENCE_MESSAGE })
  @MaxLength(120, { message: REFERENCE_MESSAGE })
  wompiReference: string
}
