import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In, IsNull } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { isUniqueViolation } from '../../identity/auth/auth.service.js'
import { Delivery } from '../../logistics/entities/delivery.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { OrderEvent } from '../../ordering/entities/order-event.entity.js'
import { OrderPayment } from '../../payments/entities/order-payment.entity.js'
import { PaymentTransaction } from '../../payments/entities/payment-transaction.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import type {
  BeneficiarySettlementDto,
  OrderSettlementDto,
  PayoutsQueryDto,
  ProviderPayoutDto,
} from '../dto/payout.dto.js'
import { PayoutAccount } from '../entities/payout-account.entity.js'
import { type BeneficiaryType, ProviderPayout } from '../entities/provider-payout.entity.js'
import { FINANCE_EVENTS, PayoutPaidEvent } from '../events/finance-events.js'
import { FinanceErrors } from '../finance.errors.js'
import { type PayoutBlock, type PayoutFacts, payoutReadiness } from './payout-rules.js'

const BENEFICIARY_LABEL: Record<BeneficiaryType, string> = {
  RESTAURANT: 'restaurante',
  COURIER: 'domiciliario',
}

const cop = (amount: bigint) => `$${new Intl.NumberFormat('es-CO').format(amount)}`

/** Lo que se lee de un pedido para decidir y mostrar sus liquidaciones. */
interface OrderContext {
  order: CustomerOrder
  delivery: Delivery | null
  restaurant: Restaurant | null
  collectionApproved: boolean
  hasRefund: boolean
  payouts: Map<BeneficiaryType, ProviderPayout>
  accounts: Map<BeneficiaryType, PayoutAccount>
}

interface Breakdown {
  providerId: string | null
  providerName: string | null
  gross: bigint
  commissionPct: string
  commission: bigint
  net: bigint
}

function breakdown(context: OrderContext, type: BeneficiaryType): Breakdown {
  const { order, delivery, restaurant } = context
  if (type === 'RESTAURANT') {
    return {
      providerId: order.restaurantId,
      providerName: restaurant?.name ?? null,
      gross: order.foodSubtotal,
      commissionPct: order.foodCommissionPct,
      commission: order.foodCommissionAmount,
      net: order.restaurantNetAmount,
    }
  }
  return {
    providerId: delivery?.courierId ?? null,
    providerName: delivery?.courier?.user?.fullName ?? null,
    gross: order.deliveryFee,
    commissionPct: order.deliveryCommissionPct,
    commission: order.deliveryCommissionAmount,
    net: order.courierNetAmount,
  }
}

function factsFor(context: OrderContext, type: BeneficiaryType): PayoutFacts {
  const { order, delivery } = context
  const account = context.accounts.get(type) ?? null
  return {
    status: order.status,
    pickedUpAt: delivery?.pickedUpAt ?? null,
    deliveredAt: delivery?.deliveredAt ?? null,
    financesPostedAt: order.financesPostedAt,
    reviewedAt: delivery?.reviewedAt ?? null,
    collectionApproved: context.collectionApproved,
    hasRefund: context.hasRefund,
    payout: context.payouts.get(type) ?? null,
    account,
    net: breakdown(context, type).net,
  }
}

/**
 * Liquidaciones a los proveedores (RN-29, ADR-23; `payoutReadiness`, `reviewVerifiedDelivery`,
 * `authorizeProviderPayout` y `recordProviderPayout` del frontend). No mueve dinero: el admin paga
 * en "Pagos a terceros" de Wompi y aquí queda la autorización y la referencia.
 */
@Injectable()
export class PayoutService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: EventEmitter2,
  ) {}

  /** Pedidos entregados con el estado de liquidación de cada proveedor, del más reciente. */
  async list(query: PayoutsQueryDto): Promise<Page<OrderSettlementDto>> {
    const qb = this.dataSource.manager
      .createQueryBuilder(CustomerOrder, 'o')
      .where(`o.status = 'DELIVERED'`)
      .orderBy('o.created_at', 'DESC')
      .addOrderBy('o.id', 'ASC')
      .take(query.limit)
      .skip(query.offset)
    const paidCount = `(SELECT count(*) FROM provider_payout pp
      WHERE pp.order_id = o.id AND pp.paid_at IS NOT NULL)`
    if (query.status === 'PAID') qb.andWhere(`${paidCount} = 2`)
    if (query.status === 'PENDING') qb.andWhere(`${paidCount} < 2`)
    const [orders, total] = await qb.getManyAndCount()
    const contexts = await this.contexts(this.dataSource.manager, orders)
    return {
      items: contexts.map((context) => this.toDto(context)),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async detail(orderId: string): Promise<OrderSettlementDto> {
    const order = await this.dataSource.manager.findOneBy(CustomerOrder, { id: orderId })
    if (!order) throw FinanceErrors.orderNotFound()
    const [context] = await this.contexts(this.dataSource.manager, [order])
    return this.toDto(context)
  }

  /** Corroborar la entrega (`reviewVerifiedDelivery`): solo DELIVERED con ambos QR, una vez. */
  async reviewDelivery(orderId: string, actorUserId: string): Promise<OrderSettlementDto> {
    await this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId)
      const delivery = await manager.findOneBy(Delivery, { orderId })
      if (order.status !== 'DELIVERED' || !delivery?.pickedUpAt || !delivery.deliveredAt) {
        throw FinanceErrors.deliveryNotReviewable()
      }
      const result = await manager.update(
        Delivery,
        { orderId, reviewedAt: IsNull() },
        { reviewedAt: () => 'now()', reviewedByUserId: actorUserId },
      )
      if (result.affected !== 1) throw FinanceErrors.deliveryAlreadyReviewed()
      await manager.insert(OrderEvent, {
        orderId,
        eventType: 'DELIVERY_REVIEWED',
        actorUserId,
        description: 'Entrega corroborada por superadministración',
      })
    })
    return this.detail(orderId)
  }

  /**
   * Autoriza el pago a un proveedor copiando la cuenta, el monto y la comisión. El pedido se
   * bloquea (`FOR UPDATE`) y la cuenta se lee `FOR SHARE`, así un cambio de cuenta simultáneo espera;
   * `uq_provider_payout_order` impide en todo caso una segunda autorización.
   */
  async authorize(
    orderId: string,
    type: BeneficiaryType,
    actorUserId: string,
  ): Promise<OrderSettlementDto> {
    try {
      await this.dataSource.transaction(async (manager) => {
        const order = await this.lockOrder(manager, orderId)
        const [context] = await this.contexts(manager, [order], true)
        const blocked = payoutReadiness(factsFor(context, type))
        if (blocked) throw blockedError(blocked)
        const account = context.accounts.get(type)!
        const amounts = breakdown(context, type)
        await manager.insert(ProviderPayout, {
          orderId,
          beneficiaryType: type,
          payoutAccountId: account.id,
          beneficiaryLabel: account.beneficiaryLabel,
          destinationMasked: account.destinationMasked,
          amount: amounts.net,
          commissionPct: amounts.commissionPct,
          commissionAmount: amounts.commission,
          authorizedByUserId: actorUserId,
        })
        await manager.insert(OrderEvent, {
          orderId,
          eventType: 'PAYOUT_AUTHORIZED',
          actorUserId,
          description: `Pago a ${BENEFICIARY_LABEL[type]} autorizado por ${cop(amounts.net)}`,
          metadata: { beneficiary: type, amount: amounts.net.toString() },
        })
      })
    } catch (error) {
      if (isUniqueViolation(error, 'uq_provider_payout_order')) {
        throw FinanceErrors.payoutAlreadyAuthorized()
      }
      throw error
    }
    return this.detail(orderId)
  }

  /**
   * Registra la referencia del pago hecho en Wompi. `UPDATE … WHERE paid_at IS NULL` evita un
   * doble registro; `uq_provider_payout_wompi_ref` (sin distinguir mayúsculas) una referencia
   * repetida, también entre dos peticiones simultáneas.
   */
  async recordPaid(
    orderId: string,
    type: BeneficiaryType,
    wompiReference: string,
    actorUserId: string,
  ): Promise<OrderSettlementDto> {
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.lockOrder(manager, orderId)
        const payout = await manager.findOneBy(ProviderPayout, { orderId, beneficiaryType: type })
        if (!payout) throw FinanceErrors.payoutNotAuthorized()
        if (payout.paidAt) throw FinanceErrors.payoutAlreadyPaid()
        const taken = await manager
          .createQueryBuilder(ProviderPayout, 'p')
          .where('lower(p.wompi_reference) = lower(:reference)', { reference: wompiReference })
          .getExists()
        if (taken) throw FinanceErrors.payoutReferenceTaken()
        const result = await manager.update(
          ProviderPayout,
          { id: payout.id, paidAt: IsNull() },
          { wompiReference, paidAt: () => 'now()', paidByUserId: actorUserId },
        )
        if (result.affected !== 1) throw FinanceErrors.payoutAlreadyPaid()
        await manager.insert(OrderEvent, {
          orderId,
          eventType: 'PAYOUT_PAID',
          actorUserId,
          description: `Pago a ${BENEFICIARY_LABEL[type]} corroborado en Wompi: ${wompiReference}`,
          metadata: { beneficiary: type },
        })
      })
    } catch (error) {
      if (isUniqueViolation(error, 'uq_provider_payout_wompi_ref')) {
        throw FinanceErrors.payoutReferenceTaken()
      }
      throw error
    }
    this.events.emit(FINANCE_EVENTS.payoutPaid, new PayoutPaidEvent(orderId, type))
    return this.detail(orderId)
  }

  private async lockOrder(manager: EntityManager, orderId: string): Promise<CustomerOrder> {
    const order = await manager.findOne(CustomerOrder, {
      where: { id: orderId },
      lock: { mode: 'pessimistic_write' },
    })
    if (!order) throw FinanceErrors.orderNotFound()
    return order
  }

  private async contexts(
    manager: EntityManager,
    orders: readonly CustomerOrder[],
    lockAccounts = false,
  ): Promise<OrderContext[]> {
    if (!orders.length) return []
    const orderIds = orders.map((order) => order.id)
    const [deliveries, restaurants, payments, refunds, payouts] = await Promise.all([
      manager.find(Delivery, {
        where: { orderId: In(orderIds) },
        relations: { courier: { user: true } },
      }),
      manager.find(Restaurant, {
        where: { id: In([...new Set(orders.map((order) => order.restaurantId))]) },
        select: { id: true, name: true },
      }),
      manager.find(OrderPayment, { where: { orderId: In(orderIds) } }),
      manager.find(PaymentTransaction, {
        where: { orderId: In(orderIds), transactionType: 'REFUND' },
        select: { id: true, orderId: true },
      }),
      manager.find(ProviderPayout, { where: { orderId: In(orderIds) } }),
    ])
    const deliveryOf = new Map(deliveries.map((delivery) => [delivery.orderId, delivery]))
    const courierIds = [
      ...new Set(
        deliveries.flatMap((delivery) => (delivery.courierId ? [delivery.courierId] : [])),
      ),
    ]
    const accounts = await manager.find(PayoutAccount, {
      where: [
        { restaurantId: In(restaurants.map((restaurant) => restaurant.id)), active: true },
        ...(courierIds.length ? [{ courierId: In(courierIds), active: true }] : []),
      ],
      ...(lockAccounts ? { lock: { mode: 'pessimistic_read' as const } } : {}),
    })
    const restaurantOf = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]))
    return orders.map((order) => {
      const delivery = deliveryOf.get(order.id) ?? null
      const own = payments.filter((payment) => payment.orderId === order.id)
      return {
        order,
        delivery,
        restaurant: restaurantOf.get(order.restaurantId) ?? null,
        collectionApproved: own.length > 0 && own.every((payment) => payment.status === 'APPROVED'),
        hasRefund: refunds.some((refund) => refund.orderId === order.id),
        payouts: new Map(
          payouts
            .filter((payout) => payout.orderId === order.id)
            .map((payout) => [payout.beneficiaryType, payout]),
        ),
        accounts: new Map(
          accounts.flatMap((account): Array<[BeneficiaryType, PayoutAccount]> => {
            if (account.restaurantId === order.restaurantId) return [['RESTAURANT', account]]
            if (delivery?.courierId && account.courierId === delivery.courierId) {
              return [['COURIER', account]]
            }
            return []
          }),
        ),
      }
    })
  }

  private toDto(context: OrderContext): OrderSettlementDto {
    const { order, delivery } = context
    const discount = order.foodDiscountAmount + order.deliveryDiscountAmount
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      createdAt: order.createdAt.toISOString(),
      total: order.totalAmount.toString(),
      platformDiscount: discount.toString(),
      platformNet: (
        order.foodCommissionAmount +
        order.deliveryCommissionAmount -
        discount
      ).toString(),
      deliveryReviewedAt: delivery?.reviewedAt?.toISOString() ?? null,
      collectionApproved: context.collectionApproved,
      restaurant: this.beneficiaryDto(context, 'RESTAURANT'),
      courier: this.beneficiaryDto(context, 'COURIER'),
    }
  }

  private beneficiaryDto(context: OrderContext, type: BeneficiaryType): BeneficiarySettlementDto {
    const amounts = breakdown(context, type)
    const payout = context.payouts.get(type) ?? null
    const blocked = payoutReadiness(factsFor(context, type))
    const state = payout?.paidAt ? 'PAID' : payout ? 'AUTHORIZED' : blocked ? 'BLOCKED' : 'READY'
    const shownBlock = state === 'BLOCKED' ? blocked : null
    return {
      beneficiary: type,
      providerId: amounts.providerId,
      providerName: amounts.providerName,
      gross: amounts.gross.toString(),
      commissionPct: amounts.commissionPct,
      commission: amounts.commission.toString(),
      net: amounts.net.toString(),
      state,
      blockedReason: shownBlock?.code ?? null,
      blockedMessage: shownBlock?.message ?? null,
      payout: payout ? toPayoutDto(payout) : null,
    }
  }
}

function blockedError(blocked: PayoutBlock): Error {
  if (blocked.code === 'PAYOUT_ALREADY_AUTHORIZED') return FinanceErrors.payoutAlreadyAuthorized()
  if (blocked.code === 'PAYOUT_ALREADY_PAID') return FinanceErrors.payoutAlreadyPaid()
  return FinanceErrors.payoutNotReady(blocked.code, blocked.message)
}

export function toPayoutDto(payout: ProviderPayout): ProviderPayoutDto {
  return {
    id: payout.id,
    beneficiaryLabel: payout.beneficiaryLabel,
    destinationMasked: payout.destinationMasked,
    amount: payout.amount.toString(),
    commissionPct: payout.commissionPct,
    commissionAmount: payout.commissionAmount.toString(),
    authorizedAt: payout.authorizedAt.toISOString(),
    wompiReference: payout.wompiReference,
    paidAt: payout.paidAt?.toISOString() ?? null,
  }
}
