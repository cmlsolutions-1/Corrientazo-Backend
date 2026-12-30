import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger'
import { HousingDetailsDto } from '../../customer-account/dto/housing.dto.js'
import { Transform } from 'class-transformer'
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  CART_ITEM_TYPES,
  type CartItemType,
} from '../../customer-account/entities/cart-item.entity.js'
import {
  MEAL_SERVICES,
  type MealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import {
  ASSIGNMENT_STATUSES,
  type AssignmentStatus,
} from '../../logistics/entities/delivery.entity.js'
import { OrderPaymentStatusDto, ProviderOrderPaymentDto } from '../../payments/dto/payment.dto.js'
import { ORDER_STATUSES, type OrderStatus } from '../entities/customer-order.entity.js'
import { ORDER_EVENT_TYPES, type OrderEventType } from '../entities/order-event.entity.js'

// ---- Salida ----

export class OrderRestaurantDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() slug: string
  @ApiProperty() name: string
}

export class OrderItemOptionDto {
  @ApiProperty({ example: 'Proteína' }) group: string
  @ApiProperty({ example: 'Pechuga a la plancha' }) name: string
  @ApiProperty({ example: '9000' }) price: string
}

export class OrderItemDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: CART_ITEM_TYPES }) type: CartItemType
  @ApiProperty() name: string
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ example: '15000' }) unitPrice: string
  @ApiProperty() quantity: number
  @ApiProperty({ example: '30000' }) lineTotal: string
  @ApiProperty() note: string
  @ApiProperty({ type: OrderItemOptionDto, isArray: true }) options: OrderItemOptionDto[]
}

export class OrderEventDto {
  @ApiProperty({ enum: ORDER_EVENT_TYPES }) type: OrderEventType
  @ApiProperty({ enum: ORDER_STATUSES, nullable: true }) fromStatus: OrderStatus | null
  @ApiProperty({ enum: ORDER_STATUSES, nullable: true }) toStatus: OrderStatus | null
  @ApiProperty({ example: 'Estado: Confirmado' }) description: string
  @ApiProperty({ format: 'date-time' }) at: string
}

/** Lo que ve el cliente de su pedido (sin comisiones ni netos de los proveedores). */
export class CustomerOrderSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty({ format: 'uuid' }) checkoutId: string
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus
  @ApiProperty({ example: 'Pendiente de aceptación' }) statusLabel: string
  @ApiProperty({
    enum: ORDER_STATUSES,
    isArray: true,
    description: 'Acciones del cliente: CANCELLED = puede cancelar (POST /v1/orders/:id/cancel)',
  })
  allowedTransitions: OrderStatus[]
  @ApiProperty({ type: OrderRestaurantDto }) restaurant: OrderRestaurantDto
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Programado' })
  scheduledFor: string | null
  @ApiProperty({ example: 35, description: 'Minutos estimados de preparación' })
  prepEstimateMinutes: number
  @ApiProperty({ example: '30000' }) foodSubtotal: string
  @ApiProperty({ example: '4000' }) deliveryFee: string
  @ApiProperty({ example: '0' }) foodDiscount: string
  @ApiProperty({ example: '400' }) deliveryDiscount: string
  @ApiProperty({ type: String, isArray: true }) platformPromotionNames: string[]
  @ApiProperty({ example: '33600' }) total: string
  @ApiProperty({ description: 'Unidades del pedido' }) itemCount: number
  @ApiProperty({
    type: OrderPaymentStatusDto,
    nullable: true,
    description: 'Estado de cobro por concepto; null en pedidos anteriores a los pagos',
  })
  payment: OrderPaymentStatusDto | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class OrderCourierDto {
  @ApiProperty({ example: 'Juan David' }) name: string
}

/** La entrega vista por el cliente. */
export class CustomerOrderDeliveryDto {
  @ApiProperty({ enum: ASSIGNMENT_STATUSES }) assignmentStatus: AssignmentStatus
  @ApiProperty({ type: OrderCourierDto, nullable: true }) courier: OrderCourierDto | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) deliveredAt: string | null
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'corrientazo:v1:delivery:<orderId>:<token>',
    description:
      'QR de entrega que el cliente muestra al domiciliario. Solo mientras va EN_CAMINO.',
  })
  deliveryQr: string | null
}

/**
 * Destino tal como se copió en `delivery` al pagar (no cambia si el cliente edita la dirección).
 * Es lo que el frontend mostraba como `addressSnapshot`.
 */
export class OrderDestinationDto {
  @ApiProperty({ example: 'Casa' }) label: string
  @ApiProperty({ example: 'Calle 12 # 14-20' }) addressLine: string
  @ApiProperty({ example: 'Centro' }) sector: string
  @ApiProperty({ example: 'Portón verde', description: 'Vacío si no hay' }) reference: string
}

/**
 * El cliente también ve las coordenadas y el detalle de vivienda de su destino (el restaurante
 * no: solo el texto, D-32).
 */
export class CustomerOrderDestinationDto extends IntersectionType(
  OrderDestinationDto,
  HousingDetailsDto,
) {
  @ApiProperty({ type: String, nullable: true, example: '4.533889' }) latitude: string | null
  @ApiProperty({ type: String, nullable: true, example: '-75.681111' }) longitude: string | null
}

export class CustomerOrderDetailDto extends CustomerOrderSummaryDto {
  @ApiProperty({ type: OrderItemDto, isArray: true }) items: OrderItemDto[]
  @ApiProperty({ type: OrderEventDto, isArray: true, description: 'Historial, del más antiguo' })
  history: OrderEventDto[]
  @ApiProperty({
    type: CustomerOrderDeliveryDto,
    nullable: true,
    description: 'null en pedidos creados antes de la logística',
  })
  delivery: CustomerOrderDeliveryDto | null
  @ApiProperty({
    type: CustomerOrderDestinationDto,
    nullable: true,
    description: 'null en pedidos creados antes de la logística',
  })
  destination: CustomerOrderDestinationDto | null
}

export class OrderCustomerDto {
  @ApiProperty({ example: 'Camila Rojas' }) name: string
}

/** Lo que ve el restaurante: su comisión y su neto, no los del domicilio. */
export class RestaurantOrderSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus
  @ApiProperty() statusLabel: string
  @ApiProperty({
    enum: ORDER_STATUSES,
    isArray: true,
    description:
      'Estados a los que el restaurante puede llevarlo (POST …/transitions). Sin pago aprobado ' +
      'no incluye CONFIRMED ni PREPARING (D-15)',
  })
  allowedTransitions: OrderStatus[]
  @ApiProperty({
    type: ProviderOrderPaymentDto,
    description: '"Esperando pago" o "Pagado" (D-15); sin montos ni referencias',
  })
  payment: ProviderOrderPaymentDto
  @ApiProperty({ type: OrderCustomerDto }) customer: OrderCustomerDto
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) scheduledFor: string | null
  @ApiProperty() prepEstimateMinutes: number
  @ApiProperty({ example: '30000' }) foodSubtotal: string
  @ApiProperty({ example: '15.00' }) foodCommissionPct: string
  @ApiProperty({ example: '4500' }) foodCommission: string
  @ApiProperty({ example: '25500', description: 'subtotal − comisión (no cambia con descuentos)' })
  restaurantNet: string
  @ApiProperty() itemCount: number
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

/** La entrega vista por el restaurante. */
export class RestaurantOrderDeliveryDto {
  @ApiProperty({ enum: ASSIGNMENT_STATUSES }) assignmentStatus: AssignmentStatus
  @ApiProperty({ type: OrderCourierDto, nullable: true }) courier: OrderCourierDto | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'corrientazo:v1:pickup:<orderId>:<token>',
    description: 'QR de recogida que el restaurante muestra. Desde READY hasta que se recoge.',
  })
  pickupQr: string | null
}

export class RestaurantOrderDetailDto extends RestaurantOrderSummaryDto {
  @ApiProperty({ type: OrderItemDto, isArray: true }) items: OrderItemDto[]
  @ApiProperty({ type: OrderEventDto, isArray: true }) history: OrderEventDto[]
  @ApiProperty({ type: RestaurantOrderDeliveryDto, nullable: true })
  delivery: RestaurantOrderDeliveryDto | null
  @ApiProperty({
    type: OrderDestinationDto,
    nullable: true,
    description: 'Sin coordenadas: el restaurante solo veía el texto de la dirección',
  })
  destination: OrderDestinationDto | null
}

export class CustomerOrderPageDto {
  @ApiProperty({ type: CustomerOrderSummaryDto, isArray: true }) items: CustomerOrderSummaryDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class RestaurantOrderPageDto {
  @ApiProperty({ type: RestaurantOrderSummaryDto, isArray: true })
  items: RestaurantOrderSummaryDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

// ---- Entrada ----

/** Filtros del panel del restaurante (operator-experience.tsx). */
export const RESTAURANT_ORDER_FILTERS = {
  ACTIVE: ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'ON_THE_WAY'],
  NEW: ['PENDING'],
  PREPARING: ['CONFIRMED', 'PREPARING'],
  READY: ['READY', 'ON_THE_WAY'],
  DELIVERED: ['DELIVERED'],
  INCIDENTS: ['NOT_RECEIVED'],
} as const satisfies Record<string, readonly OrderStatus[]>
export type RestaurantOrderFilter = keyof typeof RESTAURANT_ORDER_FILTERS
const FILTER_KEYS = Object.keys(RESTAURANT_ORDER_FILTERS) as RestaurantOrderFilter[]

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

export class RestaurantOrdersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: FILTER_KEYS,
    default: 'ACTIVE',
    description:
      'ACTIVE (cola FIFO), NEW, PREPARING (confirmados y en preparación), READY (listos y en ' +
      'camino), DELIVERED e INCIDENTS (no recibidos). Los dos últimos, del más reciente.',
  })
  @IsOptional()
  @IsIn(FILTER_KEYS, { message: `filter debe ser uno de: ${FILTER_KEYS.join(', ')}.` })
  filter?: RestaurantOrderFilter

  @ApiPropertyOptional({ description: 'Busca por número de pedido o nombre del cliente' })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'q debe ser texto.' })
  @MaxLength(100, { message: 'La búsqueda admite máximo 100 caracteres.' })
  q?: string
}

/** Lo que el restaurante puede pedir (matriz de autorización, plan §4). */
export const RESTAURANT_TARGET_STATUSES = ['CONFIRMED', 'REJECTED', 'PREPARING', 'READY'] as const
export type RestaurantTargetStatus = (typeof RESTAURANT_TARGET_STATUSES)[number]

export class RestaurantTransitionDto {
  @ApiProperty({ enum: RESTAURANT_TARGET_STATUSES })
  @IsIn(RESTAURANT_TARGET_STATUSES, {
    message: `to debe ser uno de: ${RESTAURANT_TARGET_STATUSES.join(', ')}.`,
  })
  to: RestaurantTargetStatus
}
