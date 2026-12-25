import type { DataSource } from 'typeorm'
import { FinanceReportsService } from './finance-reports.service.js'

function serviceWith(queries: unknown[][], entity: Record<string, unknown> = {}) {
  const query = vi.fn()
  for (const rows of queries) query.mockResolvedValueOnce(rows)
  const manager = {
    findOne: vi.fn().mockResolvedValue(entity.findOne ?? null),
    countBy: vi.fn().mockResolvedValue(entity.countBy ?? 0),
  }
  const dataSource = { query, manager } as unknown as DataSource
  return { service: new FinanceReportsService(dataSource), query, manager }
}

describe('FinanceReportsService', () => {
  it('las finanzas del restaurante salen de sus pedidos consolidados, con estado de pago', async () => {
    const { service, query } = serviceWith(
      [
        [
          {
            verified: 2,
            gross: '24000',
            commission: '3600',
            net: '20400',
            pending: '10200',
            paid: '10200',
          },
        ],
        [
          {
            id: 'o2',
            number: 'COR-1052',
            created_at: new Date('2026-12-21T17:00:00Z'),
            gross: '12000',
            pct: '15.00',
            commission: '1800',
            net: '10200',
            authorized_at: new Date('2026-12-21T18:00:00Z'),
            paid_at: null,
          },
          {
            id: 'o1',
            number: 'COR-1051',
            created_at: new Date('2026-12-20T17:00:00Z'),
            gross: '12000',
            pct: '15.00',
            commission: '1800',
            net: '10200',
            authorized_at: new Date('2026-12-20T18:00:00Z'),
            paid_at: new Date('2026-12-20T19:00:00Z'),
          },
        ],
      ],
      { findOne: { id: 'r1' } },
    )
    const finance = await service.restaurantFinance('u-rest1', { limit: 20, offset: 0 })
    expect(finance.summary).toEqual({
      verifiedDeliveries: 2,
      gross: '24000',
      commission: '3600',
      net: '20400',
      pendingNet: '10200',
      paidNet: '10200',
    })
    expect(finance.items.map((item) => item.payoutStatus)).toEqual(['AUTHORIZED', 'PAID'])
    expect(finance.total).toBe(2)
    const [sql, params] = query.mock.calls[0] as [string, unknown[]]
    expect(sql).toContain('o.restaurant_id = $1 AND o.finances_posted_at IS NOT NULL')
    expect(sql).toContain("p.beneficiary_type = 'RESTAURANT'")
    expect(params).toEqual(['r1'])
  })

  it('el domiciliario ve la tarifa de domicilio de sus entregas', async () => {
    const { service, query } = serviceWith(
      [[{ verified: 0, gross: '0', commission: '0', net: '0', pending: '0', paid: '0' }], []],
      { findOne: { id: 'd1' } },
    )
    await service.courierFinance('u-courier1', { limit: 20, offset: 0 })
    const [sql] = query.mock.calls[0] as [string]
    expect(sql).toContain('JOIN delivery d ON d.order_id = o.id')
    expect(sql).toContain('d.courier_id = $1')
    expect(sql).toContain('sum(o.delivery_fee)')
    expect(sql).toContain('sum(o.courier_net_amount)')
  })

  it('sin perfil de proveedor es 404', async () => {
    const { service } = serviceWith([])
    await expect(service.restaurantFinance('u-x', { limit: 20, offset: 0 })).rejects.toMatchObject({
      code: 'RESTAURANT_NOT_FOUND',
    })
    await expect(service.courierFinance('u-x', { limit: 20, offset: 0 })).rejects.toMatchObject({
      code: 'COURIER_NOT_FOUND',
    })
  })

  it('el ingreso de la plataforma es la comisión menos los descuentos de Corrientazo', async () => {
    const { service } = serviceWith(
      [
        [
          {
            active: 3,
            delivered: 2,
            cancelled: 1,
            rejected: 0,
            not_received: 1,
            commission: '5000',
            discount: '400',
          },
        ],
      ],
      { countBy: 6 },
    )
    expect(await service.adminMetrics()).toEqual({
      activeOrders: 3,
      activeRestaurants: 6,
      commission: '5000',
      platformDiscount: '400',
      platformRevenue: '4600',
      delivered: 2,
      cancelled: 1,
      rejected: 0,
      notReceived: 1,
    })
  })
})
