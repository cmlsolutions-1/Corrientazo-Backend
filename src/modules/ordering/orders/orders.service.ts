import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, type Repository } from 'typeorm'
import type { Page, PageQueryDto } from '../../../common/pagination/page.dto.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import {
  type CustomerOrderDetailDto,
  type CustomerOrderSummaryDto,
  RESTAURANT_ORDER_FILTERS,
  type RestaurantOrderDetailDto,
  type RestaurantOrdersQueryDto,
  type RestaurantOrderSummaryDto,
} from '../dto/order.dto.js'
import { CustomerOrder } from '../entities/customer-order.entity.js'
import { OrderEvent } from '../entities/order-event.entity.js'
import { OrderingErrors } from '../ordering.errors.js'
import {
  ORDER_RELATIONS,
  toCustomerOrderDetail,
  toCustomerOrderSummary,
  toRestaurantOrderDetail,
  toRestaurantOrderSummary,
} from './order.mapper.js'

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')

/** Lecturas de pedidos por rol. La propiedad se aplica en la consulta: lo ajeno es 404. */
@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(CustomerOrder) private readonly orders: Repository<CustomerOrder>,
    @InjectRepository(OrderEvent) private readonly events: Repository<OrderEvent>,
    @InjectRepository(AppUser) private readonly users: Repository<AppUser>,
  ) {}

  /** Pedidos del cliente, del más reciente al más antiguo (`/pedidos` del frontend). */
  async listForCustomer(
    customerId: string,
    page: PageQueryDto,
  ): Promise<Page<CustomerOrderSummaryDto>> {
    const [orders, total] = await this.orders.findAndCount({
      where: { customerId },
      relations: ORDER_RELATIONS,
      order: { createdAt: 'DESC', orderNumber: 'DESC' },
      take: page.limit,
      skip: page.offset,
    })
    return { items: orders.map(toCustomerOrderSummary), total, ...page }
  }

  async detailForCustomer(customerId: string, orderId: string): Promise<CustomerOrderDetailDto> {
    const order = await this.findOne({ id: orderId, customerId })
    return toCustomerOrderDetail(order, await this.history(order.id))
  }

  /**
   * Cola y filtros del panel del restaurante: los activos del más antiguo al más reciente (FIFO);
   * entregados e incidencias, del más reciente. `q` busca en el número y el nombre del cliente.
   */
  async listForRestaurant(
    restaurantId: string,
    query: RestaurantOrdersQueryDto,
  ): Promise<Page<RestaurantOrderSummaryDto>> {
    const filter = query.filter ?? 'ACTIVE'
    const direction = filter === 'DELIVERED' || filter === 'INCIDENTS' ? 'DESC' : 'ASC'
    const ids = this.orders
      .createQueryBuilder('o')
      .select('o.id', 'id')
      .innerJoin(AppUser, 'u', 'u.id = o.customer_id')
      .where('o.restaurant_id = :restaurantId', { restaurantId })
      .andWhere('o.status IN (:...statuses)', { statuses: RESTAURANT_ORDER_FILTERS[filter] })
    if (query.q) {
      ids.andWhere(`(o.order_number ILIKE :q OR u.full_name ILIKE :q)`, {
        q: `%${escapeLike(query.q)}%`,
      })
    }
    const total = await ids.getCount()
    const rows = await ids
      .orderBy('o.created_at', direction)
      .addOrderBy('o.order_number', direction)
      .limit(query.limit)
      .offset(query.offset)
      .getRawMany<{ id: string }>()

    const orders = rows.length
      ? await this.orders.find({
          where: { id: In(rows.map((row) => row.id)) },
          relations: ORDER_RELATIONS,
        })
      : []
    const names = await this.customerNames(orders)
    const byId = new Map(orders.map((order) => [order.id, order]))
    return {
      items: rows.map((row) => {
        const order = byId.get(row.id)!
        return toRestaurantOrderSummary(order, names.get(order.customerId) ?? '')
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async detailForRestaurant(
    restaurantId: string,
    orderId: string,
  ): Promise<RestaurantOrderDetailDto> {
    const order = await this.findOne({ id: orderId, restaurantId })
    const names = await this.customerNames([order])
    return toRestaurantOrderDetail(
      order,
      names.get(order.customerId) ?? '',
      await this.history(order.id),
    )
  }

  private async findOne(
    where: { id: string } & ({ customerId: string } | { restaurantId: string }),
  ): Promise<CustomerOrder> {
    const order = await this.orders.findOne({ where, relations: ORDER_RELATIONS })
    if (!order) throw OrderingErrors.orderNotFound()
    return order
  }

  private history(orderId: string): Promise<OrderEvent[]> {
    return this.events.find({ where: { orderId }, order: { createdAt: 'ASC', id: 'ASC' } })
  }

  private async customerNames(orders: readonly CustomerOrder[]): Promise<Map<string, string>> {
    const ids = [...new Set(orders.map((order) => order.customerId))]
    if (!ids.length) return new Map()
    const users = await this.users.find({
      where: { id: In(ids) },
      select: { id: true, fullName: true },
    })
    return new Map(users.map((user) => [user.id, user.fullName]))
  }
}
