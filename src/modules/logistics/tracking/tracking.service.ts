import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import type { CourierLocationDto } from '../dto/courier.dto.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { isFreshLocation } from './location-freshness.js'

/**
 * Seguimiento en vivo para el cliente (`customer-tracking-map.tsx`): la última posición del
 * domiciliario de su pedido, solo mientras va EN_CAMINO y si tiene 15 minutos o menos (ADR-25).
 */
@Injectable()
export class TrackingService {
  constructor(
    @InjectRepository(CustomerOrder) private readonly orders: Repository<CustomerOrder>,
  ) {}

  async courierLocation(
    customerId: string,
    orderId: string,
    now = new Date(),
  ): Promise<CourierLocationDto> {
    const order = await this.orders.findOne({
      where: { id: orderId, customerId },
      relations: { delivery: { courier: true } },
    })
    if (!order) throw OrderingErrors.orderNotFound()
    const courier = order.delivery?.courier
    if (
      order.status !== 'ON_THE_WAY' ||
      !courier ||
      courier.currentLatitude === null ||
      courier.currentLongitude === null ||
      !isFreshLocation(courier.locationUpdatedAt, now)
    ) {
      throw LogisticsErrors.locationUnavailable()
    }
    return {
      latitude: Number(courier.currentLatitude),
      longitude: Number(courier.currentLongitude),
      accuracy: courier.locationAccuracyM === null ? null : Number(courier.locationAccuracyM),
      at: courier.locationUpdatedAt.toISOString(),
    }
  }
}
