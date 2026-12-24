import type {
  CustomerOrderDetailDto,
  CustomerOrderSummaryDto,
  OrderEventDto,
  OrderItemDto,
  RestaurantOrderDetailDto,
  RestaurantOrderSummaryDto,
} from '../dto/order.dto.js'
import type { CustomerOrder } from '../entities/customer-order.entity.js'
import type { OrderEvent } from '../entities/order-event.entity.js'
import { STATUS_LABEL } from '../order-state-machine.js'

/** Relaciones que necesitan los DTO de pedido. */
export const ORDER_RELATIONS = {
  restaurant: true,
  checkout: true,
  foodPlatformPromotion: true,
  deliveryPlatformPromotion: true,
  items: { options: true },
} as const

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
    createdAt: order.createdAt.toISOString(),
  }
}

export function toCustomerOrderDetail(
  order: CustomerOrder,
  events: readonly OrderEvent[],
): CustomerOrderDetailDto {
  return { ...toCustomerOrderSummary(order), items: toItems(order), history: toHistory(events) }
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

export function toRestaurantOrderDetail(
  order: CustomerOrder,
  customerName: string,
  events: readonly OrderEvent[],
): RestaurantOrderDetailDto {
  return {
    ...toRestaurantOrderSummary(order, customerName),
    items: toItems(order),
    history: toHistory(events),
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
