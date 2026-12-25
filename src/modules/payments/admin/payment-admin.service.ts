import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, In, Not } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import type { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { Checkout } from '../../ordering/entities/checkout.entity.js'
import { OrderEvent } from '../../ordering/entities/order-event.entity.js'
import type { DeferredEvent } from '../../ordering/order-lifecycle.hooks.js'
import type { AdminChargeDto, AdminRefundDto, RefundsQueryDto } from '../dto/payment.dto.js'
import { OrderPayment } from '../entities/order-payment.entity.js'
import { PaymentTransaction } from '../entities/payment-transaction.entity.js'
import { PaymentLedger } from '../payment-ledger.service.js'
import { PaymentsErrors } from '../payments.errors.js'
import { toAdminCharge, toAdminRefund } from './payment-admin.mapper.js'

const CHARGE_RELATIONS = {
  checkout: { user: true, orders: { restaurant: true } },
  confirmedBy: true,
} as const
const REFUND_RELATIONS = {
  order: { restaurant: true },
  checkout: { user: true },
  confirmedBy: true,
} as const

/**
 * Superadministración de pagos: recaudo manual por compra (inconsistencia 46), compras por
 * corroborar y reembolsos pendientes. Mientras no haya webhook en producción, el admin corrobora el
 * recaudo en el dashboard de Wompi y lo registra aquí; un webhook posterior del mismo cobro no
 * duplica nada (el cobro ya está APPROVED).
 */
@Injectable()
export class PaymentAdminService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ledger: PaymentLedger,
    private readonly events: EventEmitter2,
  ) {}

  /** Cobros de compras sin aprobar (PENDING, rechazados, con error o expirados), los más viejos primero. */
  async pendingCollections(page: PageQueryDto): Promise<Page<AdminChargeDto>> {
    const [rows, total] = await this.dataSource.getRepository(PaymentTransaction).findAndCount({
      where: { transactionType: 'CHARGE', status: Not('APPROVED') },
      relations: CHARGE_RELATIONS,
      order: { createdAt: 'ASC', id: 'ASC' },
      take: page.limit,
      skip: page.offset,
    })
    return { items: rows.map(toAdminCharge), total, limit: page.limit, offset: page.offset }
  }

  async charge(checkoutId: string): Promise<AdminChargeDto> {
    const charge = await this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { checkoutId, transactionType: 'CHARGE' },
      relations: CHARGE_RELATIONS,
    })
    if (!charge) throw await this.missingCharge(checkoutId)
    return toAdminCharge(charge)
  }

  async collect(checkoutId: string, reference: string, adminId: string): Promise<AdminChargeDto> {
    let deferred: DeferredEvent[] = []
    await this.dataSource.transaction(async (manager) => {
      await this.ledger.lockReferences(manager)
      const charge = await manager.findOne(PaymentTransaction, {
        where: { checkoutId, transactionType: 'CHARGE' },
        lock: { mode: 'pessimistic_write' },
      })
      if (!charge) throw await this.missingCharge(checkoutId)
      if (charge.status === 'APPROVED') throw PaymentsErrors.alreadyCollected()
      if (await this.ledger.referenceTaken(manager, charge.gateway, reference, charge.id)) {
        throw PaymentsErrors.referenceTaken()
      }
      await manager.update(
        PaymentTransaction,
        { id: charge.id },
        {
          status: 'APPROVED',
          gatewayReference: reference,
          statusDetail: 'Recaudo corroborado manualmente en el dashboard de la pasarela',
          confirmedByUserId: adminId,
          confirmedAt: new Date(),
        },
      )
      deferred = await this.ledger.approveCharge(manager, charge, adminId, 'MANUAL')
    })
    for (const event of deferred) this.events.emit(event.name, event.payload)
    return this.charge(checkoutId)
  }

  async refunds(query: RefundsQueryDto): Promise<Page<AdminRefundDto>> {
    const pending = (query.status ?? 'PENDING') === 'PENDING'
    const [rows, total] = await this.dataSource.getRepository(PaymentTransaction).findAndCount({
      where: { transactionType: 'REFUND', status: pending ? 'PENDING' : Not('PENDING') },
      relations: REFUND_RELATIONS,
      order: { createdAt: pending ? 'ASC' : 'DESC', id: 'ASC' },
      take: query.limit,
      skip: query.offset,
    })
    return { items: rows.map(toAdminRefund), total, limit: query.limit, offset: query.offset }
  }

  /**
   * El admin ejecutó el reembolso fuera del sistema (no se llama a la API de reembolsos de la
   * pasarela) y registra su referencia: los conceptos aprobados del pedido pasan a REFUNDED.
   */
  async executeRefund(
    refundId: string,
    reference: string,
    adminId: string,
  ): Promise<AdminRefundDto> {
    await this.dataSource.transaction(async (manager) => {
      await this.ledger.lockReferences(manager)
      const refund = await manager.findOne(PaymentTransaction, {
        where: { id: refundId, transactionType: 'REFUND' },
        lock: { mode: 'pessimistic_write' },
      })
      if (!refund?.orderId) throw PaymentsErrors.refundNotFound()
      if (refund.status !== 'PENDING') throw PaymentsErrors.refundNotPending()
      if (await this.ledger.referenceTaken(manager, refund.gateway, reference, refund.id)) {
        throw PaymentsErrors.referenceTaken()
      }
      const now = new Date()
      await manager.update(
        PaymentTransaction,
        { id: refund.id },
        {
          status: 'APPROVED',
          gatewayReference: reference,
          statusDetail: 'Reembolso ejecutado y registrado manualmente',
          confirmedByUserId: adminId,
          confirmedAt: now,
        },
      )
      const approved = await manager.find(OrderPayment, {
        where: { orderId: refund.orderId, status: 'APPROVED' },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      })
      if (!approved.length) return
      await manager.update(
        OrderPayment,
        { id: In(approved.map((p) => p.id)) },
        { status: 'REFUNDED', statusChangedAt: now, statusChangedByUserId: adminId },
      )
      await manager.insert(OrderEvent, {
        orderId: refund.orderId,
        eventType: 'PAYMENT_STATUS_CHANGED',
        actorUserId: adminId,
        description: 'Reembolso ejecutado',
        metadata: {
          status: 'REFUNDED',
          concepts: approved.map((p) => p.concept),
          transactionId: refund.id,
        },
      })
    })
    const refund = await this.dataSource.getRepository(PaymentTransaction).findOneOrFail({
      where: { id: refundId },
      relations: REFUND_RELATIONS,
    })
    return toAdminRefund(refund)
  }

  private async missingCharge(checkoutId: string) {
    const exists = await this.dataSource.getRepository(Checkout).existsBy({ id: checkoutId })
    return exists ? PaymentsErrors.chargeNotFound() : PaymentsErrors.checkoutNotFound()
  }
}
