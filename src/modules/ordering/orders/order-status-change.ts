import type { EntityManager } from 'typeorm'
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js'
import { CustomerOrder, type OrderStatus } from '../entities/customer-order.entity.js'
import { OrderEvent } from '../entities/order-event.entity.js'
import { RELEASING_STATUSES, STATUS_LABEL } from '../order-state-machine.js'
import { OrderingErrors } from '../ordering.errors.js'

/**
 * Cambia el estado de un pedido dentro de una transacción y registra STATUS_CHANGED. Bloqueo
 * optimista (`WHERE status = :de AND version = :v`): de dos peticiones simultáneas, solo una cambia
 * el pedido y la otra recibe 409. Con REJECTED o CANCELLED fija `stock_released_at`.
 *
 * La validan quien la llama: `OrderTransitionsService` (restaurante y cliente) y el flujo del
 * domiciliario (logística), que además exige el QR.
 */
export async function applyStatusChange(
  manager: EntityManager,
  order: Pick<CustomerOrder, 'id' | 'status' | 'version'>,
  to: OrderStatus,
  actorUserId: string | null,
  extra: QueryDeepPartialEntity<CustomerOrder> = {},
  description = `Estado: ${STATUS_LABEL[to]}`,
): Promise<void> {
  const releasing = RELEASING_STATUSES.includes(to)
  const result = await manager
    .createQueryBuilder()
    .update(CustomerOrder)
    .set({
      ...extra,
      status: to,
      version: () => 'version + 1',
      ...(releasing ? { stockReleasedAt: () => 'now()' } : {}),
    })
    .where('id = :id AND status = :from AND version = :version', {
      id: order.id,
      from: order.status,
      version: order.version,
    })
    .execute()
  if (result.affected !== 1) throw OrderingErrors.concurrentUpdate()
  await manager.insert(OrderEvent, {
    orderId: order.id,
    eventType: 'STATUS_CHANGED',
    fromStatus: order.status,
    toStatus: to,
    actorUserId,
    description,
  })
}
