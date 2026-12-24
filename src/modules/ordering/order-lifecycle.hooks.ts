import { Injectable } from '@nestjs/common'
import type { EntityManager } from 'typeorm'
import type { OrderStatus } from './entities/customer-order.entity.js'

/** Destino copiado del checkout: lo que necesitará `delivery` (schema.sql §8). */
export interface OrderDestination {
  cityId: string
  addressLabel: string
  addressLine: string
  sector: string
  reference: string
  latitude: string | null
  longitude: string | null
  distanceKm: number
}

export interface CreatedOrder {
  orderId: string
  restaurantId: string
  deliveryFee: bigint
  destination: OrderDestination
}

/**
 * Punto de extensión dentro de la transacción del pedido, para lo que depende de tablas de fases
 * siguientes. Se ejecuta en la misma transacción (`manager`): si falla, no queda nada a medias.
 * - Fase 6 (logística): crear `delivery` con el destino y asignar domiciliario; al rechazar o
 *   cancelar, liberar la entrega (D-6).
 * - Fase 7 (pagos): crear `order_payment` FOOD y DELIVERY en PENDING.
 */
export abstract class OrderLifecycleHooks {
  abstract ordersCreated(manager: EntityManager, orders: readonly CreatedOrder[]): Promise<void>

  abstract orderReleased(
    manager: EntityManager,
    order: { orderId: string; status: OrderStatus },
  ): Promise<void>
}

/** Implementación de la Fase 5: aún no existen `delivery` ni `order_payment`. */
@Injectable()
export class NoopOrderLifecycleHooks extends OrderLifecycleHooks {
  ordersCreated(): Promise<void> {
    return Promise.resolve()
  }

  orderReleased(): Promise<void> {
    return Promise.resolve()
  }
}
