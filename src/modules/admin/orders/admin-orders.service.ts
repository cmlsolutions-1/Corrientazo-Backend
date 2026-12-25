import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type FindOptionsWhere, In } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import {
  ACTIVE_ORDER_STATUSES,
  CustomerOrder,
} from '../../ordering/entities/customer-order.entity.js'
import { ORDER_RELATIONS, toCustomerOrderSummary } from '../../ordering/orders/order.mapper.js'
import type { AdminOrderSummaryDto, AdminOrdersQueryDto } from './admin-orders.dto.js'

/** "Vista de pedidos" del superadministrador: por restaurante y estado, del más reciente. */
@Injectable()
export class AdminOrdersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(query: AdminOrdersQueryDto): Promise<Page<AdminOrderSummaryDto>> {
    const where: FindOptionsWhere<CustomerOrder> = {}
    if (query.restaurantId) where.restaurantId = query.restaurantId
    if (query.status === 'ACTIVE') where.status = In([...ACTIVE_ORDER_STATUSES])
    else if (query.status) where.status = query.status
    const [orders, total] = await this.dataSource.manager.findAndCount(CustomerOrder, {
      where,
      relations: ORDER_RELATIONS,
      order: { createdAt: 'DESC', orderNumber: 'DESC' },
      take: query.limit,
      skip: query.offset,
    })
    const customerIds = [...new Set(orders.map((order) => order.customerId))]
    const customers = customerIds.length
      ? await this.dataSource.manager.find(AppUser, {
          where: { id: In(customerIds) },
          select: { id: true, fullName: true },
        })
      : []
    const nameOf = new Map(customers.map((user) => [user.id, user.fullName]))
    return {
      items: orders.map((order) => {
        const courier = order.delivery?.courier
        return {
          ...toCustomerOrderSummary(order),
          customer: { id: order.customerId, name: nameOf.get(order.customerId) ?? '' },
          courier: courier ? { id: courier.id, name: courier.user?.fullName ?? '' } : null,
          foodCommissionPct: order.foodCommissionPct,
          foodCommission: order.foodCommissionAmount.toString(),
          deliveryCommissionPct: order.deliveryCommissionPct,
          deliveryCommission: order.deliveryCommissionAmount.toString(),
          restaurantNet: order.restaurantNetAmount.toString(),
          courierNet: order.courierNetAmount.toString(),
        }
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }
}
