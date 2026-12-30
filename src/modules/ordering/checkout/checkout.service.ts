import { randomUUID } from 'node:crypto'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { housingOf } from '../../customer-account/housing.js'
import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In } from 'typeorm'
import {
  CartQuoteService,
  type PreparedGroup,
  type PreparedQuote,
} from '../../customer-account/cart/cart-quote.service.js'
import type { EvaluatedLine } from '../../customer-account/cart/cart.service.js'
import { CartService } from '../../customer-account/cart/cart.service.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { CartItem } from '../../customer-account/entities/cart-item.entity.js'
import { PlatformPaymentMethod } from '../../finance/entities/platform-payment-method.entity.js'
import { CheckoutPaymentsService } from '../../payments/checkout-payments.service.js'
import type { CheckoutResultDto, CreateCheckoutDto } from '../dto/checkout.dto.js'
import { Checkout } from '../entities/checkout.entity.js'
import { CustomerOrder } from '../entities/customer-order.entity.js'
import { OrderEvent } from '../entities/order-event.entity.js'
import { OrderItemOption } from '../entities/order-item-option.entity.js'
import { OrderItem } from '../entities/order-item.entity.js'
import { ORDER_EVENTS, OrderCreatedEvent } from '../events/order-events.js'
import {
  type CreatedOrder,
  type DeferredEvent,
  OrderLifecycleHooks,
} from '../order-lifecycle.hooks.js'
import { OrderingErrors } from '../ordering.errors.js'
import { ORDER_RELATIONS, toCustomerOrderSummary } from '../orders/order.mapper.js'

const DEFAULT_PAYMENT_METHOD = 'WOMPI'
/** `prep_minutes` por defecto de un producto (schema.sql §4), para pedidos sin productos. */
const DEFAULT_PREP_MINUTES = 30

type Outcome = { kind: 'created' | 'replayed'; checkoutId: string } | { kind: 'pricesChanged' }

export interface CheckoutOutcome {
  checkout: CheckoutResultDto
  /** true = la misma Idempotency-Key ya había creado este checkout (no se creó nada nuevo). */
  replayed: boolean
}

/**
 * Confirma el carrito (`confirmOrder` de checkout-experience.tsx) en una sola transacción:
 * revalida con las reglas de la cotización, crea el checkout y un pedido por restaurante con sus
 * copias, descuenta el inventario de forma atómica, registra CREATED y vacía el carrito. Si algo
 * falla, no queda nada a medias. Después del commit emite `order.created`.
 *
 * Concurrencia: la fila del carrito se bloquea (`FOR UPDATE`), así que dos envíos del mismo
 * cliente se serializan y el segundo con la misma Idempotency-Key devuelve el primero. Entre
 * clientes distintos, `UPDATE … WHERE stock >= q` decide quién se lleva la última unidad.
 *
 * El cobro (Fase 7) lo crea `PaymentLifecycleHooks` en la misma transacción: un CHARGE por la suma
 * de los totales calculados aquí; la respuesta trae los datos firmados para abrir Wompi.
 */
@Injectable()
export class CheckoutService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cart: CartService,
    private readonly quotes: CartQuoteService,
    private readonly hooks: OrderLifecycleHooks,
    private readonly events: EventEmitter2,
    private readonly payments: CheckoutPaymentsService,
  ) {}

  async checkout(
    userId: string,
    idempotencyKey: string,
    dto: CreateCheckoutDto,
    now = new Date(),
  ): Promise<CheckoutOutcome> {
    let created: CustomerOrder[] = []
    let deferred: DeferredEvent[] = []
    const outcome = await this.dataSource.transaction(async (manager): Promise<Outcome> => {
      const cartId = await this.cart.lockCart(manager, userId)
      const existing = await manager.findOne(Checkout, { where: { idempotencyKey } })
      if (existing) {
        if (!sameRequest(existing, userId, dto)) throw OrderingErrors.idempotencyKeyReused()
        return { kind: 'replayed', checkoutId: existing.id }
      }

      // Bloque B: el domiciliario debe poder llamar al cliente durante la entrega.
      const customer = await manager.findOne(AppUser, {
        select: { id: true, phone: true },
        where: { id: userId },
      })
      if (!customer?.phone) throw OrderingErrors.phoneRequired()
      const paymentMethodCode = await this.paymentMethod(manager, dto.paymentMethodCode)
      const prepared = await this.quotes.prepare(userId, dto, now, manager)
      if (prepared.blockers.length) throw OrderingErrors.checkoutBlocked(prepared.blockers)
      // Como el frontend: si un precio cambió, se actualiza el carrito y se pide revisar.
      if (await this.refreshChangedPrices(manager, prepared.lines)) return { kind: 'pricesChanged' }

      const checkoutId = randomUUID()
      await manager.insert(Checkout, {
        id: checkoutId,
        userId,
        paymentMethodCode,
        deliveryMode: prepared.mode,
        requestedFor: prepared.mode === 'SCHEDULED' ? prepared.requestedAt : null,
        idempotencyKey,
      })
      const orders: CreatedOrder[] = []
      for (const group of prepared.groups) {
        orders.push(await this.createOrder(manager, checkoutId, userId, group, prepared))
      }
      await decrementStock(manager, prepared.lines)
      await manager.delete(CartItem, { cartId })
      deferred = await this.hooks.ordersCreated(manager, orders)
      created = await manager.find(CustomerOrder, {
        where: { id: In(orders.map((order) => order.orderId)) },
      })
      return { kind: 'created', checkoutId }
    })

    if (outcome.kind === 'pricesChanged') throw OrderingErrors.pricesChanged()
    for (const order of created) {
      this.events.emit(
        ORDER_EVENTS.created,
        new OrderCreatedEvent(
          order.id,
          order.orderNumber,
          order.checkoutId,
          order.customerId,
          order.restaurantId,
        ),
      )
    }
    for (const event of deferred) this.events.emit(event.name, event.payload)
    return { checkout: await this.load(outcome.checkoutId), replayed: outcome.kind === 'replayed' }
  }

  /** D-15: solo Wompi (canal GATEWAY); sin efectivo, contra entrega ni transferencia manual. */
  private async paymentMethod(manager: EntityManager, code = DEFAULT_PAYMENT_METHOD) {
    const method = await manager.findOne(PlatformPaymentMethod, {
      where: { code, active: true, channel: 'GATEWAY' },
    })
    if (!method) throw OrderingErrors.paymentMethodUnavailable()
    return method.code
  }

  /** Actualiza `cart_item.unit_price` de las líneas cuyo precio cambió. */
  private async refreshChangedPrices(
    manager: EntityManager,
    lines: readonly EvaluatedLine[],
  ): Promise<boolean> {
    const changed = lines.filter((line) => line.dto.priceChanged)
    for (const line of changed) {
      await manager.update(
        CartItem,
        { id: line.item.id },
        { unitPrice: line.evaluation.currentUnitPrice },
      )
    }
    return changed.length > 0
  }

  private async createOrder(
    manager: EntityManager,
    checkoutId: string,
    customerId: string,
    group: PreparedGroup,
    prepared: PreparedQuote,
  ): Promise<CreatedOrder> {
    const { settlement, restaurant } = group
    const orderId = randomUUID()
    const fee = group.fee!
    await manager.insert(CustomerOrder, {
      id: orderId,
      checkoutId,
      customerId,
      restaurantId: restaurant.id,
      prepEstimateMinutes: prepEstimate(group.lines),
      foodSubtotal: settlement.foodSubtotal,
      deliveryFee: fee,
      foodCommissionPct: settlement.foodCommissionPct,
      deliveryCommissionPct: settlement.deliveryCommissionPct,
      foodPlatformPromotionId: settlement.discount.food.promotion?.id ?? null,
      foodDiscountAmount: settlement.discount.food.amount,
      deliveryPlatformPromotionId: settlement.discount.delivery.promotion?.id ?? null,
      deliveryDiscountAmount: settlement.discount.delivery.amount,
    })
    for (const line of group.lines) await insertItem(manager, orderId, line)
    await manager.insert(OrderEvent, {
      orderId,
      eventType: 'CREATED',
      toStatus: 'PENDING',
      actorUserId: customerId,
      description: 'Pedido creado',
      metadata: { checkoutId, distanceKm: group.distanceKm! },
    })

    const address = prepared.address!
    return {
      orderId,
      restaurantId: restaurant.id,
      deliveryFee: fee,
      courierId: group.courier?.courierId ?? null,
      destination: {
        cityId: address.cityId,
        addressLabel: address.label,
        addressLine: address.addressLine,
        sector: address.sector,
        reference: address.reference,
        ...housingOf(address),
        latitude: address.latitude,
        longitude: address.longitude,
        distanceKm: group.distanceKm!,
      },
    }
  }

  /** La compra de un cliente (la de otro es 404), con el estado de su cobro. */
  async loadForCustomer(userId: string, checkoutId: string): Promise<CheckoutResultDto> {
    const owned = await this.dataSource.getRepository(Checkout).existsBy({ id: checkoutId, userId })
    if (!owned) throw OrderingErrors.checkoutNotFound()
    return this.load(checkoutId)
  }

  async load(checkoutId: string): Promise<CheckoutResultDto> {
    const checkout = await this.dataSource.getRepository(Checkout).findOneOrFail({
      where: { id: checkoutId },
      relations: { orders: ORDER_RELATIONS },
    })
    const orders = (checkout.orders ?? [])
      .map((order) => toCustomerOrderSummary({ ...order, checkout }))
      .sort((a, b) => a.orderNumber.localeCompare(b.orderNumber, 'es', { numeric: true }))
    return {
      id: checkout.id,
      deliveryMode: checkout.deliveryMode,
      requestedFor: checkout.requestedFor?.toISOString() ?? null,
      paymentMethodCode: checkout.paymentMethodCode,
      total: orders.reduce((sum, order) => sum + BigInt(order.total), 0n).toString(),
      orders,
      payment: await this.payments.forCheckout(checkout.id),
      createdAt: checkout.createdAt.toISOString(),
    }
  }
}

/** La misma Idempotency-Key solo vale para repetir la misma compra del mismo cliente. */
function sameRequest(existing: Checkout, userId: string, dto: CreateCheckoutDto): boolean {
  const mode = dto.mode ?? 'ASAP'
  const requestedFor = dto.requestedFor ? new Date(dto.requestedFor).getTime() : null
  return (
    existing.userId === userId &&
    existing.deliveryMode === mode &&
    (existing.requestedFor?.getTime() ?? null) === requestedFor &&
    existing.paymentMethodCode === (dto.paymentMethodCode ?? DEFAULT_PAYMENT_METHOD)
  )
}

/** El mayor tiempo de preparación de los productos (`preparationEstimate` del frontend). */
function prepEstimate(lines: readonly EvaluatedLine[]): number {
  const minutes = lines.flatMap((line) =>
    line.item.product ? [line.item.product.prepMinutes] : [],
  )
  return minutes.length ? Math.max(...minutes) : DEFAULT_PREP_MINUTES
}

async function insertItem(
  manager: EntityManager,
  orderId: string,
  line: EvaluatedLine,
): Promise<void> {
  const orderItemId = randomUUID()
  await manager.insert(OrderItem, {
    id: orderItemId,
    orderId,
    itemType: line.item.itemType,
    productId: line.item.productId,
    promotionId: line.evaluation.appliedPromotionId,
    itemName: line.dto.name,
    mealService: line.evaluation.mealService,
    unitPrice: line.evaluation.currentUnitPrice,
    quantity: line.item.quantity,
    note: line.item.note,
  })
  if (line.dto.options.length) {
    await manager.insert(
      OrderItemOption,
      line.dto.options.map((option) => ({
        orderItemId,
        customMenuOptionId: option.id,
        groupName: option.group,
        optionName: option.name,
        price: BigInt(option.price),
      })),
    )
  }
}

/**
 * Descuenta el inventario de los productos (`stock -= quantity` del frontend) con
 * `UPDATE … WHERE stock >= q`: si otro pedido se llevó las unidades, la fila no cambia y se revierte
 * todo el checkout. En orden de id para que dos checkouts no se bloqueen en cruz.
 */
async function decrementStock(manager: EntityManager, lines: readonly EvaluatedLine[]) {
  const quantities = new Map<string, number>()
  for (const line of lines) {
    if (line.item.itemType !== 'PRODUCT') continue
    const id = line.item.productId!
    quantities.set(id, (quantities.get(id) ?? 0) + line.item.quantity)
  }
  for (const [productId, quantity] of [...quantities].sort(([a], [b]) => a.localeCompare(b))) {
    const result = await manager
      .createQueryBuilder()
      .update(Product)
      .set({ stock: () => 'stock - :quantity' })
      .where('id = :productId AND stock >= :quantity', { productId, quantity })
      .execute()
    if (result.affected !== 1) throw OrderingErrors.insufficientStock()
  }
}
