import type { AppUser } from '../../identity/entities/app-user.entity.js'
import type { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import type {
  AdminChargeDto,
  AdminChargeOrderDto,
  AdminRefundDto,
  PayerDto,
  PersonRefDto,
} from '../dto/payment.dto.js'
import type { PaymentTransaction } from '../entities/payment-transaction.entity.js'
import { isExpired } from '../payment-state.js'

const person = (user: AppUser | null | undefined): PersonRefDto | null =>
  user ? { id: user.id, name: user.fullName } : null

const payer = (user: AppUser | undefined): PayerDto => ({
  id: user?.id ?? '',
  name: user?.fullName ?? '',
  email: user?.email ?? '',
})

const toOrder = (order: CustomerOrder): AdminChargeOrderDto => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  restaurantName: order.restaurant?.name ?? '',
  total: order.totalAmount.toString(),
})

/** Requiere `checkout.user`, `checkout.orders.restaurant` y `confirmedBy`. */
export function toAdminCharge(charge: PaymentTransaction): AdminChargeDto {
  const checkout = charge.checkout!
  return {
    transactionId: charge.id,
    checkoutId: charge.checkoutId,
    status: charge.status,
    expired: isExpired(charge),
    statusDetail: charge.statusDetail,
    amount: charge.amount.toString(),
    currency: charge.currency,
    gateway: charge.gateway,
    gatewayReference: charge.gatewayReference,
    confirmedBy: person(charge.confirmedBy),
    confirmedAt: charge.confirmedAt?.toISOString() ?? null,
    customer: payer(checkout.user),
    orders: [...(checkout.orders ?? [])]
      .sort((a, b) => a.orderNumber.localeCompare(b.orderNumber, 'es', { numeric: true }))
      .map(toOrder),
    createdAt: charge.createdAt.toISOString(),
  }
}

/** Requiere `order.restaurant`, `checkout.user` y `confirmedBy`. Sin pedido = cobro duplicado. */
export function toAdminRefund(refund: PaymentTransaction): AdminRefundDto {
  return {
    id: refund.id,
    checkoutId: refund.checkoutId,
    reason: refund.orderId ? 'ORDER_RELEASED' : 'DUPLICATE_CHARGE',
    order: refund.order ? toOrder(refund.order) : null,
    customer: payer(refund.checkout?.user),
    amount: refund.amount.toString(),
    currency: refund.currency,
    status: refund.status,
    gatewayReference: refund.gatewayReference,
    executedBy: person(refund.confirmedBy),
    executedAt: refund.confirmedAt?.toISOString() ?? null,
    createdAt: refund.createdAt.toISOString(),
  }
}
