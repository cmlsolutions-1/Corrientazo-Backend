import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsIn, IsOptional, IsUUID } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { CustomerOrderSummaryDto } from '../../ordering/dto/order.dto.js'
import { ORDER_STATUSES } from '../../ordering/entities/customer-order.entity.js'

export const ADMIN_ORDER_STATUS_FILTERS = ['ACTIVE', ...ORDER_STATUSES] as const
export type AdminOrderStatusFilter = (typeof ADMIN_ORDER_STATUS_FILTERS)[number]

export class AdminOrdersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: '"Filtrar por restaurante"' })
  @IsOptional()
  @IsUUID('all', { message: 'restaurantId debe ser un identificador válido.' })
  restaurantId?: string

  @ApiPropertyOptional({
    enum: ADMIN_ORDER_STATUS_FILTERS,
    description: 'Un estado, o ACTIVE = los no terminales',
  })
  @IsOptional()
  @IsIn(ADMIN_ORDER_STATUS_FILTERS, {
    message: `status debe ser uno de: ${ADMIN_ORDER_STATUS_FILTERS.join(', ')}.`,
  })
  status?: AdminOrderStatusFilter
}

export class AdminOrderPartyDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
}

/** Lo que ve el admin de un pedido: lo del cliente más las partes y la liquidación. */
export class AdminOrderSummaryDto extends CustomerOrderSummaryDto {
  @ApiProperty({ type: AdminOrderPartyDto }) customer: AdminOrderPartyDto
  @ApiProperty({ type: AdminOrderPartyDto, nullable: true }) courier: AdminOrderPartyDto | null
  @ApiProperty({ example: '15.00' }) foodCommissionPct: string
  @ApiProperty({ example: '4500' }) foodCommission: string
  @ApiProperty({ example: '10.00' }) deliveryCommissionPct: string
  @ApiProperty({ example: '400' }) deliveryCommission: string
  @ApiProperty({ example: '25500' }) restaurantNet: string
  @ApiProperty({ example: '3600' }) courierNet: string
}

export class AdminOrderPageDto {
  @ApiProperty({ type: AdminOrderSummaryDto, isArray: true }) items: AdminOrderSummaryDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}
