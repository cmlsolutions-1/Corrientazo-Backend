import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator'
import { CheckoutPaymentDto } from '../../payments/dto/payment.dto.js'
import { DELIVERY_MODES, type CheckoutDeliveryMode } from '../entities/checkout.entity.js'
import { CustomerOrderSummaryDto } from './order.dto.js'

// ---- Entrada ----

/**
 * Confirmar el carrito. Mismos campos que `GET /cart/quote` más el medio de pago. Nunca se reciben
 * montos: el servidor recotiza todo.
 */
export class CreateCheckoutDto {
  @ApiProperty({ format: 'uuid', description: 'Dirección propia de entrega' })
  @IsUUID('all', { message: 'addressId debe ser un identificador válido.' })
  addressId: string

  @ApiPropertyOptional({ enum: DELIVERY_MODES, default: 'ASAP' })
  @IsOptional()
  @IsIn(DELIVERY_MODES, { message: 'mode debe ser ASAP o SCHEDULED.' })
  mode?: CheckoutDeliveryMode

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-12-26T12:30:00-05:00',
    description: 'Obligatorio con SCHEDULED; no se permite con ASAP',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Selecciona una fecha y una hora válidas.' })
  requestedFor?: string

  @ApiPropertyOptional({ default: 'WOMPI', description: 'Hoy solo WOMPI' })
  @IsOptional()
  @IsString({ message: 'paymentMethodCode debe ser texto.' })
  @MaxLength(20, { message: 'paymentMethodCode admite máximo 20 caracteres.' })
  paymentMethodCode?: string
}

// ---- Salida ----

export class CheckoutResultDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: DELIVERY_MODES }) deliveryMode: CheckoutDeliveryMode
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  requestedFor: string | null
  @ApiProperty({ example: 'WOMPI' }) paymentMethodCode: string
  @ApiProperty({ example: '33600', description: 'Suma de los totales de los pedidos' })
  total: string
  @ApiProperty({ type: CustomerOrderSummaryDto, isArray: true, description: 'Uno por restaurante' })
  orders: CustomerOrderSummaryDto[]
  @ApiProperty({
    type: CheckoutPaymentDto,
    nullable: true,
    description: 'Cobro único de la compra (Wompi); null si el medio de pago no es de pasarela',
  })
  payment: CheckoutPaymentDto | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
}
