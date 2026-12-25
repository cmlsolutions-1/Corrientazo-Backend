import { ApiProperty } from '@nestjs/swagger'

export const PROVIDER_PAYOUT_STATUSES = ['PENDING', 'AUTHORIZED', 'PAID'] as const
export type ProviderPayoutStatus = (typeof PROVIDER_PAYOUT_STATUSES)[number]

/** Totales del panel "Finanzas" del proveedor (`FinancePanel`). */
export class ProviderFinanceSummaryDto {
  @ApiProperty({ description: 'Entregas verificadas con finanzas consolidadas' })
  verifiedDeliveries: number
  @ApiProperty({ example: '60000', description: '"Bruto consolidado"' }) gross: string
  @ApiProperty({ example: '9000', description: '"Comisión plataforma"' }) commission: string
  @ApiProperty({ example: '51000', description: 'Bruto − comisión' }) net: string
  @ApiProperty({ example: '25500', description: '"Neto por liquidar": sin pago registrado' })
  pendingNet: string
  @ApiProperty({ example: '25500', description: 'Pagos registrados (provider_payout)' })
  paidNet: string
}

export class ProviderFinanceOrderDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty({ format: 'date-time' }) createdAt: string
  @ApiProperty({ example: '30000' }) gross: string
  @ApiProperty({ example: '15.00', description: 'Porcentaje histórico del pedido' })
  commissionPct: string
  @ApiProperty({ example: '4500' }) commission: string
  @ApiProperty({ example: '25500' }) net: string
  @ApiProperty({ enum: PROVIDER_PAYOUT_STATUSES }) payoutStatus: ProviderPayoutStatus
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) paidAt: string | null
}

export class ProviderFinanceDto {
  @ApiProperty({ type: ProviderFinanceSummaryDto }) summary: ProviderFinanceSummaryDto
  @ApiProperty({ type: ProviderFinanceOrderDto, isArray: true }) items: ProviderFinanceOrderDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

/** "Resumen de plataforma" del superadministrador (pestaña pedidos). */
export class AdminMetricsDto {
  @ApiProperty({ description: 'Pedidos no terminales' }) activeOrders: number
  @ApiProperty({ description: 'Restaurantes activos (de toda la plataforma)' })
  activeRestaurants: number
  @ApiProperty({ example: '9000', description: 'Comisiones de pedidos consolidados' })
  commission: string
  @ApiProperty({ example: '400', description: 'Descuentos de Corrientazo de esos pedidos' })
  platformDiscount: string
  @ApiProperty({ example: '8600', description: '"Ingreso plataforma": comisión − descuentos' })
  platformRevenue: string
  @ApiProperty() delivered: number
  @ApiProperty({ description: 'Cancelados por el cliente' }) cancelled: number
  @ApiProperty({ description: 'Rechazados por el restaurante' }) rejected: number
  @ApiProperty() notReceived: number
}
