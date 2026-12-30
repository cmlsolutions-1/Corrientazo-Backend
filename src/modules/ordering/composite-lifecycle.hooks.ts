import { Injectable } from '@nestjs/common'
import type { EntityManager } from 'typeorm'
import { DeliveryLifecycleHooks } from '../logistics/delivery-lifecycle.hooks.js'
import { PaymentLifecycleHooks } from '../payments/payment-lifecycle.hooks.js'
import {
  type CreatedOrder,
  type DeferredEvent,
  OrderLifecycleHooks,
  type OrderStatusChange,
} from './order-lifecycle.hooks.js'

/**
 * Ejecuta, en orden y dentro de la misma transacción, los ganchos de logística y de pagos. Si
 * cualquiera falla, se revierte todo.
 */
@Injectable()
export class CompositeOrderLifecycleHooks extends OrderLifecycleHooks {
  private readonly hooks: readonly OrderLifecycleHooks[]

  constructor(delivery: DeliveryLifecycleHooks, payments: PaymentLifecycleHooks) {
    super()
    this.hooks = [delivery, payments]
  }

  async ordersCreated(
    manager: EntityManager,
    orders: readonly CreatedOrder[],
  ): Promise<DeferredEvent[]> {
    const deferred: DeferredEvent[] = []
    for (const hook of this.hooks) deferred.push(...(await hook.ordersCreated(manager, orders)))
    return deferred
  }

  async beforeStatusChange(manager: EntityManager, change: OrderStatusChange): Promise<void> {
    for (const hook of this.hooks) await hook.beforeStatusChange(manager, change)
  }

  async statusChanged(manager: EntityManager, change: OrderStatusChange): Promise<DeferredEvent[]> {
    const deferred: DeferredEvent[] = []
    for (const hook of this.hooks) deferred.push(...(await hook.statusChanged(manager, change)))
    return deferred
  }
}
