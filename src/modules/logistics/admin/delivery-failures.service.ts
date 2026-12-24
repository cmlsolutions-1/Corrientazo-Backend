import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, In, IsNull, Not } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { OrderEvent } from '../../ordering/entities/order-event.entity.js'
import type { DeliveryFailureDto, DeliveryFailuresQueryDto } from '../dto/admin-logistics.dto.js'
import { Delivery, FAILURE_REASON_LABEL } from '../entities/delivery.entity.js'
import { LogisticsErrors } from '../logistics.errors.js'

/**
 * Casos NO_RECIBIDO (D-4, provisional). El domiciliario los deja pendientes de revisión
 * (`failed_at` sin `failure_resolved_at`, índice `ix_delivery_open_failures`). Resolver solo
 * registra la nota, quién y cuándo (evento DELIVERY_FAILURE_RESOLVED): no reembolsa, no devuelve
 * inventario y no liquida. El movimiento de dinero se decide en las Fases 7 y 8.
 */
@Injectable()
export class DeliveryFailuresService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(query: DeliveryFailuresQueryDto): Promise<Page<DeliveryFailureDto>> {
    const open = (query.status ?? 'OPEN') === 'OPEN'
    const [rows, total] = await this.dataSource.getRepository(Delivery).findAndCount({
      where: { failedAt: Not(IsNull()), failureResolvedAt: open ? IsNull() : Not(IsNull()) },
      relations: { order: { restaurant: true }, courier: { user: true } },
      order: { failedAt: open ? 'ASC' : 'DESC', orderId: 'ASC' },
      take: query.limit,
      skip: query.offset,
    })
    const customerIds = [...new Set(rows.map((row) => row.order!.customerId))]
    const users = customerIds.length
      ? await this.dataSource.getRepository(AppUser).find({
          where: { id: In(customerIds) },
          select: { id: true, fullName: true },
        })
      : []
    const names = new Map(users.map((user) => [user.id, user.fullName]))
    return {
      items: rows.map((row) => toFailureDto(row, names.get(row.order!.customerId) ?? '')),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async resolve(orderId: string, note: string, actorUserId: string): Promise<DeliveryFailureDto> {
    await this.dataSource.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .update(Delivery)
        .set({
          failureResolvedAt: () => 'now()',
          failureResolvedByUserId: actorUserId,
          failureResolutionNote: note,
        })
        .where('order_id = :orderId AND failed_at IS NOT NULL AND failure_resolved_at IS NULL', {
          orderId,
        })
        .execute()
      if (result.affected !== 1) {
        const failed = await manager.exists(Delivery, {
          where: { orderId, failedAt: Not(IsNull()) },
        })
        throw failed ? LogisticsErrors.failureAlreadyResolved() : LogisticsErrors.failureNotFound()
      }
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'DELIVERY_FAILURE_RESOLVED',
        actorUserId,
        description: 'Caso de entrega no completada revisado por superadministración',
      })
    })
    const row = await this.dataSource.getRepository(Delivery).findOneOrFail({
      where: { orderId },
      relations: { order: { restaurant: true }, courier: { user: true } },
    })
    const customer = await this.dataSource
      .getRepository(AppUser)
      .findOneBy({ id: row.order!.customerId })
    return toFailureDto(row, customer?.fullName ?? '')
  }
}

function toFailureDto(row: Delivery, customerName: string): DeliveryFailureDto {
  const order = row.order!
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    restaurant: { id: order.restaurant!.id, name: order.restaurant!.name },
    courier: row.courier ? { id: row.courier.id, name: row.courier.user!.fullName } : null,
    customer: { name: customerName },
    reason: row.failureReason!,
    reasonLabel: FAILURE_REASON_LABEL[row.failureReason!],
    failedAt: row.failedAt!.toISOString(),
    pendingReview: row.failureResolvedAt === null,
    resolvedAt: row.failureResolvedAt?.toISOString() ?? null,
    resolutionNote: row.failureResolutionNote,
    total: order.totalAmount.toString(),
  }
}
