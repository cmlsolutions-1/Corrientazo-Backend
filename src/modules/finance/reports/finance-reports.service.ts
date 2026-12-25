import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { Courier } from '../../logistics/entities/courier.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import type {
  AdminMetricsDto,
  ProviderFinanceDto,
  ProviderFinanceOrderDto,
  ProviderPayoutStatus,
} from '../dto/provider-finance.dto.js'
import type { BeneficiaryType } from '../entities/provider-payout.entity.js'
import { FinanceErrors } from '../finance.errors.js'

/** Columnas del pedido que corresponden a cada proveedor y cómo se llega a sus pedidos. */
const AUDIENCE: Record<
  BeneficiaryType,
  { gross: string; pct: string; commission: string; net: string; join: string; owner: string }
> = {
  RESTAURANT: {
    gross: 'o.food_subtotal',
    pct: 'o.food_commission_pct',
    commission: 'o.food_commission_amount',
    net: 'o.restaurant_net_amount',
    join: '',
    owner: 'o.restaurant_id',
  },
  COURIER: {
    gross: 'o.delivery_fee',
    pct: 'o.delivery_commission_pct',
    commission: 'o.delivery_commission_amount',
    net: 'o.courier_net_amount',
    join: 'JOIN delivery d ON d.order_id = o.id',
    owner: 'd.courier_id',
  },
}

interface SummaryRow {
  verified: number
  gross: string
  commission: string
  net: string
  pending: string
  paid: string
}

interface OrderRow {
  id: string
  number: string
  created_at: Date
  gross: string
  pct: string
  commission: string
  net: string
  authorized_at: Date | null
  paid_at: Date | null
}

const TERMINAL = `('DELIVERED', 'NOT_RECEIVED', 'CANCELLED', 'REJECTED')`

/**
 * Finanzas de los proveedores (`FinancePanel`) y métricas del admin. Solo cuentan los pedidos con
 * finanzas consolidadas (`finances_posted_at`, al verificar la entrega con QR), con el porcentaje
 * histórico de cada pedido; lo pendiente y lo pagado sale de `provider_payout`.
 */
@Injectable()
export class FinanceReportsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async restaurantFinance(ownerUserId: string, page: PageQueryDto): Promise<ProviderFinanceDto> {
    const restaurant = await this.dataSource.manager.findOne(Restaurant, {
      where: { ownerUserId },
      select: { id: true },
    })
    if (!restaurant) throw FinanceErrors.restaurantNotFound()
    return this.providerFinance('RESTAURANT', restaurant.id, page)
  }

  async courierFinance(userId: string, page: PageQueryDto): Promise<ProviderFinanceDto> {
    const courier = await this.dataSource.manager.findOne(Courier, {
      where: { userId },
      select: { id: true },
    })
    if (!courier) throw FinanceErrors.courierNotFound()
    return this.providerFinance('COURIER', courier.id, page)
  }

  private async providerFinance(
    type: BeneficiaryType,
    providerId: string,
    page: PageQueryDto,
  ): Promise<ProviderFinanceDto> {
    const a = AUDIENCE[type]
    const from = `FROM customer_order o ${a.join}
      LEFT JOIN provider_payout p ON p.order_id = o.id AND p.beneficiary_type = '${type}'
      WHERE ${a.owner} = $1 AND o.finances_posted_at IS NOT NULL`
    const [summary] = await this.dataSource.query<SummaryRow[]>(
      `SELECT count(*)::int AS verified,
              coalesce(sum(${a.gross}), 0)::text AS gross,
              coalesce(sum(${a.commission}), 0)::text AS commission,
              coalesce(sum(${a.net}), 0)::text AS net,
              coalesce(sum(${a.net}) FILTER (WHERE p.paid_at IS NULL), 0)::text AS pending,
              coalesce(sum(p.amount) FILTER (WHERE p.paid_at IS NOT NULL), 0)::text AS paid
       ${from}`,
      [providerId],
    )
    const rows = await this.dataSource.query<OrderRow[]>(
      `SELECT o.id, o.order_number AS number, o.created_at, ${a.gross}::text AS gross,
              ${a.pct}::text AS pct, ${a.commission}::text AS commission, ${a.net}::text AS net,
              p.authorized_at, p.paid_at
       ${from}
       ORDER BY o.created_at DESC, o.id
       LIMIT $2 OFFSET $3`,
      [providerId, page.limit, page.offset],
    )
    return {
      summary: {
        verifiedDeliveries: summary.verified,
        gross: summary.gross,
        commission: summary.commission,
        net: summary.net,
        pendingNet: summary.pending,
        paidNet: summary.paid,
      },
      items: rows.map(toFinanceOrder),
      total: summary.verified,
      limit: page.limit,
      offset: page.offset,
    }
  }

  /**
   * "Resumen de plataforma" (`AdminDashboard`, pestaña pedidos): `restaurantId` filtra como el
   * selector del panel, salvo los restaurantes activos, que son de toda la plataforma.
   */
  async adminMetrics(restaurantId?: string): Promise<AdminMetricsDto> {
    const params = restaurantId ? [restaurantId] : []
    const scope = restaurantId ? 'WHERE o.restaurant_id = $1' : ''
    const [orders] = await this.dataSource.query<
      Array<{
        active: number
        delivered: number
        cancelled: number
        rejected: number
        not_received: number
        commission: string
        discount: string
      }>
    >(
      `SELECT count(*) FILTER (WHERE o.status NOT IN ${TERMINAL})::int AS active,
              count(*) FILTER (WHERE o.status = 'DELIVERED')::int AS delivered,
              count(*) FILTER (WHERE o.status = 'CANCELLED')::int AS cancelled,
              count(*) FILTER (WHERE o.status = 'REJECTED')::int AS rejected,
              count(*) FILTER (WHERE o.status = 'NOT_RECEIVED')::int AS not_received,
              coalesce(sum(o.food_commission_amount + o.delivery_commission_amount)
                FILTER (WHERE o.finances_posted_at IS NOT NULL), 0)::text AS commission,
              coalesce(sum(o.food_discount_amount + o.delivery_discount_amount)
                FILTER (WHERE o.finances_posted_at IS NOT NULL), 0)::text AS discount
       FROM customer_order o ${scope}`,
      params,
    )
    const activeRestaurants = await this.dataSource.manager.countBy(Restaurant, { active: true })
    return {
      activeOrders: orders.active,
      activeRestaurants,
      commission: orders.commission,
      platformDiscount: orders.discount,
      platformRevenue: (BigInt(orders.commission) - BigInt(orders.discount)).toString(),
      delivered: orders.delivered,
      cancelled: orders.cancelled,
      rejected: orders.rejected,
      notReceived: orders.not_received,
    }
  }
}

function toFinanceOrder(row: OrderRow): ProviderFinanceOrderDto {
  const payoutStatus: ProviderPayoutStatus = row.paid_at
    ? 'PAID'
    : row.authorized_at
      ? 'AUTHORIZED'
      : 'PENDING'
  return {
    orderId: row.id,
    orderNumber: row.number,
    createdAt: row.created_at.toISOString(),
    gross: row.gross,
    commissionPct: row.pct,
    commission: row.commission,
    net: row.net,
    payoutStatus,
    paidAt: row.paid_at?.toISOString() ?? null,
  }
}
