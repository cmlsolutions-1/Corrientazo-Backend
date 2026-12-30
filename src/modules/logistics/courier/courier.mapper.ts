import type { AppUser } from '../../identity/entities/app-user.entity.js'
import type { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'
import { STATUS_LABEL } from '../../ordering/order-state-machine.js'
import type { CourierDeliveryDto, CourierIncidentDto } from '../dto/courier.dto.js'
import { type CourierIncident, INCIDENT_TYPE_LABEL } from '../entities/courier-incident.entity.js'
import type { Delivery } from '../entities/delivery.entity.js'
import { housingOf } from '../../customer-account/housing.js'

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null

export function toIncidentDto(incident: CourierIncident): CourierIncidentDto {
  return {
    id: incident.id,
    type: incident.incidentType,
    typeLabel: INCIDENT_TYPE_LABEL[incident.incidentType],
    note: incident.note,
    reportedAt: incident.reportedAt.toISOString(),
    resolvedAt: iso(incident.resolvedAt),
  }
}

/** Relaciones que necesita `toCourierDeliveryDto`. */
export const COURIER_DELIVERY_RELATIONS = {
  order: { restaurant: true, checkout: true, items: true },
} as const

/** Un servicio de la ruta. Nunca incluye `pickup_qr_token` ni `delivery_qr_token` (ADR-22). */
export function toCourierDeliveryDto(
  delivery: Delivery & { order: CustomerOrder },
  customer: Pick<AppUser, 'fullName'> | undefined,
  /** Solo el detalle con la ventana de contacto abierta (bloque B); si no, null. */
  customerPhone: string | null = null,
): CourierDeliveryDto {
  const { order } = delivery
  const restaurant = order.restaurant!
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    statusLabel: STATUS_LABEL[order.status],
    assignmentStatus: delivery.assignmentStatus,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      address: restaurant.operationalAddress,
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
    },
    destination: {
      label: delivery.addressLabel,
      addressLine: delivery.addressLine,
      sector: delivery.sector,
      reference: delivery.reference,
      ...housingOf(delivery),
      latitude: delivery.latitude,
      longitude: delivery.longitude,
    },
    customer: { name: customer?.fullName ?? '', phone: customerPhone },
    distanceKm: delivery.distanceKm,
    itemCount: (order.items ?? []).reduce((sum, item) => sum + item.quantity, 0),
    scheduledFor: iso(order.checkout?.requestedFor),
    deliveryFee: order.deliveryFee.toString(),
    deliveryCommissionPct: order.deliveryCommissionPct,
    deliveryCommission: order.deliveryCommissionAmount.toString(),
    courierNet: order.courierNetAmount.toString(),
    assignedAt: iso(delivery.assignedAt),
    acceptedAt: iso(delivery.acceptedAt),
    pickedUpAt: iso(delivery.pickedUpAt),
    deliveredAt: iso(delivery.deliveredAt),
    failureReason: delivery.failureReason,
    createdAt: order.createdAt.toISOString(),
  }
}
