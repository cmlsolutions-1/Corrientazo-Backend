import { housingOf } from '../../customer-account/housing.js'
import type { Delivery } from '../../logistics/entities/delivery.entity.js'
import { qrPayload } from '../../logistics/qr/order-qr.js'
import type {
  OrderPaymentStatusDto,
  ProviderOrderPaymentDto,
} from '../../payments/dto/payment.dto.js'
import {
  isOrderPaid,
  PROVIDER_PAYMENT_LABEL,
  providerPaymentStatus,
} from '../../payments/payment-state.js'
import type {
  CustomerOrderDeliveryDto,
  CustomerOrderDetailDto,
  CustomerOrderSummaryDto,
  OrderEventDto,
  OrderItemDto,
  OrderCourierDto,
  OrderDestinationDto,
  RestaurantOrderDeliveryDto,
  RestaurantOrderDetailDto,
  RestaurantOrderSummaryDto,
} from '../dto/order.dto.js'
import type { CustomerOrder, OrderStatus } from '../entities/customer-order.entity.js'
import type { OrderEvent } from '../entities/order-event.entity.js'
import { allowedTransitions, STATUS_LABEL } from '../order-state-machine.js'

/** Relaciones que necesitan los DTO de pedido. */
export const ORDER_RELATIONS = {
  restaurant: true,
  checkout: true,
  foodPlatformPromotion: true,
  deliveryPlatformPromotion: true,
  items: { options: true },
  delivery: { courier: { user: true } },
  payments: true,
} as const

/**
 * Las liquidaciones a los proveedores (montos y referencias de Wompi) son del admin: no salen en la
 * historia del cliente ni del restaurante (el restaurante vería lo del domiciliario).
 */
const ADMIN_ONLY_EVENTS: ReadonlySet<OrderEvent['eventType']> = new Set([
  'PAYOUT_AUTHORIZED',
  'PAYOUT_PAID',
  // D-5: quién rechazó la asignación y su motivo son del domiciliario y de Corrientazo.
  'ASSIGNMENT_REJECTED',
])

/** Sin pago aprobado, el restaurante no confirma ni prepara (D-15). */
const REQUIRE_PAYMENT: ReadonlySet<OrderStatus> = new Set(['CONFIRMED', 'PREPARING'])

const itemCount = (order: CustomerOrder) =>
  (order.items ?? []).reduce((sum, item) => sum + item.quantity, 0)

const scheduledFor = (order: CustomerOrder) => order.checkout?.requestedFor?.toISOString() ?? null

export function toCustomerOrderSummary(order: CustomerOrder): CustomerOrderSummaryDto {
  const restaurant = order.restaurant!
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    checkoutId: order.checkoutId,
    status: order.status,
    statusLabel: STATUS_LABEL[order.status],
    allowedTransitions: allowedTransitions(order.status, 'CUSTOMER'),
    restaurant: { id: restaurant.id, slug: restaurant.slug, name: restaurant.name },
    scheduledFor: scheduledFor(order),
    prepEstimateMinutes: order.prepEstimateMinutes,
    foodSubtotal: order.foodSubtotal.toString(),
    deliveryFee: order.deliveryFee.toString(),
    foodDiscount: order.foodDiscountAmount.toString(),
    deliveryDiscount: order.deliveryDiscountAmount.toString(),
    platformPromotionNames: [order.foodPlatformPromotion, order.deliveryPlatformPromotion].flatMap(
      (promotion) => (promotion ? [promotion.name] : []),
    ),
    total: order.totalAmount.toString(),
    itemCount: itemCount(order),
    payment: paymentOf(order),
    createdAt: order.createdAt.toISOString(),
  }
}

/** Para el cliente, por concepto. El restaurante ve solo `payment` resumido (D-15). */
function paymentOf(order: CustomerOrder): OrderPaymentStatusDto | null {
  const food = order.payments?.find((payment) => payment.concept === 'FOOD')
  const delivery = order.payments?.find((payment) => payment.concept === 'DELIVERY')
  return food && delivery ? { food: food.status, delivery: delivery.status } : null
}

export function toCustomerOrderDetail(
  order: CustomerOrder,
  events: readonly OrderEvent[],
): CustomerOrderDetailDto {
  return {
    ...toCustomerOrderSummary(order),
    items: toItems(order),
    history: toHistory(events.filter((event) => !ADMIN_ONLY_EVENTS.has(event.eventType))),
    delivery: toCustomerDelivery(order),
    destination: order.delivery
      ? {
          ...destinationOf(order.delivery),
          ...housingOf(order.delivery),
          latitude: order.delivery.latitude,
          longitude: order.delivery.longitude,
        }
      : null,
  }
}

export function toRestaurantOrderSummary(
  order: CustomerOrder,
  customerName: string,
): RestaurantOrderSummaryDto {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    statusLabel: STATUS_LABEL[order.status],
    allowedTransitions: restaurantTransitions(order),
    payment: restaurantPaymentOf(order),
    customer: { name: customerName },
    scheduledFor: scheduledFor(order),
    prepEstimateMinutes: order.prepEstimateMinutes,
    foodSubtotal: order.foodSubtotal.toString(),
    foodCommissionPct: order.foodCommissionPct,
    foodCommission: order.foodCommissionAmount.toString(),
    restaurantNet: order.restaurantNetAmount.toString(),
    itemCount: itemCount(order),
    createdAt: order.createdAt.toISOString(),
  }
}

function restaurantTransitions(order: CustomerOrder): OrderStatus[] {
  const paid = isOrderPaid(order.payments ?? [])
  return allowedTransitions(order.status, 'RESTAURANT').filter(
    (to) => paid || !REQUIRE_PAYMENT.has(to),
  )
}

function restaurantPaymentOf(order: CustomerOrder): ProviderOrderPaymentDto {
  const status = providerPaymentStatus(order.payments ?? [])
  return { status, label: PROVIDER_PAYMENT_LABEL[status] }
}

export function toRestaurantOrderDetail(
  order: CustomerOrder,
  customerName: string,
  events: readonly OrderEvent[],
): RestaurantOrderDetailDto {
  return {
    ...toRestaurantOrderSummary(order, customerName),
    items: toItems(order),
    // El restaurante ve el estado del cobro (`payment`), no sus movimientos (D-15).
    history: toHistory(
      events.filter(
        (event) =>
          event.eventType !== 'PAYMENT_STATUS_CHANGED' && !ADMIN_ONLY_EVENTS.has(event.eventType),
      ),
    ),
    delivery: toRestaurantDelivery(order),
    destination: order.delivery ? destinationOf(order.delivery) : null,
  }
}

function toItems(order: CustomerOrder): OrderItemDto[] {
  // order_item no guarda el orden del carrito: por nombre, para que la respuesta sea estable.
  return [...(order.items ?? [])]
    .sort((a, b) => a.itemName.localeCompare(b.itemName, 'es') || a.id.localeCompare(b.id))
    .map((item) => ({
      id: item.id,
      type: item.itemType,
      name: item.itemName,
      mealService: item.mealService,
      unitPrice: item.unitPrice.toString(),
      quantity: item.quantity,
      lineTotal: item.lineTotal.toString(),
      note: item.note,
      // Sin columna de orden en la BD: por grupo y nombre, para que la respuesta sea estable.
      options: [...(item.options ?? [])]
        .sort(
          (a, b) =>
            a.groupName.localeCompare(b.groupName, 'es') ||
            a.optionName.localeCompare(b.optionName, 'es'),
        )
        .map((option) => ({
          group: option.groupName,
          name: option.optionName,
          price: option.price.toString(),
        })),
    }))
}

function toHistory(events: readonly OrderEvent[]): OrderEventDto[] {
  return events.map((event) => ({
    type: event.eventType,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    description: event.description,
    at: event.createdAt.toISOString(),
  }))
}

const destinationOf = (delivery: Delivery): OrderDestinationDto => ({
  label: delivery.addressLabel,
  addressLine: delivery.addressLine,
  sector: delivery.sector,
  reference: delivery.reference,
})

const courierOf = (order: CustomerOrder): OrderCourierDto | null => {
  const name = order.delivery?.courier?.user?.fullName
  return name ? { name } : null
}

/**
 * ADR-22: el QR de entrega solo sale al cliente del pedido, y solo mientras va EN_CAMINO (después
 * de la recogida y antes de entregarse).
 */
function toCustomerDelivery(order: CustomerOrder): CustomerOrderDeliveryDto | null {
  const delivery = order.delivery
  if (!delivery) return null
  const showQr =
    order.status === 'ON_THE_WAY' && delivery.deliveredAt === null && delivery.deliveryQrToken
  return {
    assignmentStatus: delivery.assignmentStatus,
    courier: courierOf(order),
    pickedUpAt: delivery.pickedUpAt?.toISOString() ?? null,
    deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
    deliveryQr: showQr ? qrPayload('delivery', order.id, delivery.deliveryQrToken!) : null,
  }
}

/** ADR-22: el QR de recogida solo sale al restaurante, desde READY hasta que se recoge. */
function toRestaurantDelivery(order: CustomerOrder): RestaurantOrderDeliveryDto | null {
  const delivery = order.delivery
  if (!delivery) return null
  const showQr = order.status === 'READY' && delivery.pickedUpAt === null && delivery.pickupQrToken
  return {
    assignmentStatus: delivery.assignmentStatus,
    courier: courierOf(order),
    pickedUpAt: delivery.pickedUpAt?.toISOString() ?? null,
    pickupQr: showQr ? qrPayload('pickup', order.id, delivery.pickupQrToken!) : null,
  }
}
