import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator'
import {
  MEAL_SERVICES,
  type MealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { CART_ITEM_TYPES, type CartItemType } from '../entities/cart-item.entity.js'
import type { BlockerCode } from '../cart/quote-rules.js'
import type { LineIssueCode } from '../cart/cart-lines.js'

const MAX_QUANTITY = 999

// ---- Salida ----

export class CartRestaurantDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() slug: string
  @ApiProperty() name: string
  @ApiProperty({ description: 'false = "Restaurante cerrado"' }) active: boolean
}

export class CartOptionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Huevos rancheros' }) name: string
  @ApiProperty({ example: 'Huevos' }) group: string
  @ApiProperty({ example: '6500' }) price: string
}

export class LineIssueDto {
  @ApiProperty({
    enum: [
      'RESTAURANT_CLOSED',
      'PRODUCT_HIDDEN',
      'PRODUCT_SOLD_OUT',
      'INSUFFICIENT_STOCK',
      'PROMOTION_UNAVAILABLE',
      'OPTION_UNAVAILABLE',
    ],
  })
  code: LineIssueCode
  @ApiProperty() message: string
}

export class CartItemDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: CART_ITEM_TYPES }) type: CartItemType
  @ApiProperty({ example: 'Bandeja casera' }) name: string
  @ApiProperty({ type: String, nullable: true }) imageUrl: string | null
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ type: CartRestaurantDto }) restaurant: CartRestaurantDto
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) productId: string | null
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) promotionId: string | null
  @ApiProperty({ type: CartOptionDto, isArray: true, description: 'Solo CUSTOM_MEAL' })
  options: CartOptionDto[]
  @ApiProperty() quantity: number
  @ApiProperty() note: string
  @ApiProperty({ example: '18000', description: 'Precio visto al agregar' }) unitPrice: string
  @ApiProperty({ example: '15000', description: 'Precio vigente (lo que se cobraría hoy)' })
  currentUnitPrice: string
  @ApiProperty({ example: '30000', description: 'currentUnitPrice × quantity' }) lineTotal: string
  @ApiProperty({ description: 'El precio vigente difiere del visto al agregar' })
  priceChanged: boolean
  @ApiProperty() available: boolean
  @ApiProperty({ type: LineIssueDto, nullable: true }) issue: LineIssueDto | null
}

export class CartDto {
  @ApiProperty({ type: CartItemDto, isArray: true }) items: CartItemDto[]
  @ApiProperty({ description: 'Unidades en el carrito' }) itemCount: number
  @ApiProperty({
    example: '42000',
    description: 'Suma de las líneas disponibles, a precio vigente',
  })
  subtotal: string
  @ApiProperty() hasUnavailableItems: boolean
}

export class BlockerDto {
  @ApiProperty({
    enum: [
      'ADDRESS_REQUIRED',
      'CART_EMPTY',
      'RESTAURANT_CLOSED',
      'CITY_MISMATCH',
      'SCHEDULE_TOO_SOON',
      'SCHEDULE_TOO_FAR',
      'OUTSIDE_SCHEDULE',
      'ADDRESS_WITHOUT_LOCATION',
      'OUT_OF_COVERAGE',
      'ITEMS_UNAVAILABLE',
    ],
  })
  code: BlockerCode
  @ApiProperty() message: string
  @ApiPropertyOptional({ format: 'uuid' }) restaurantId?: string
}

export class QuoteAvailabilityDto {
  @ApiProperty() ok: boolean
  @ApiProperty({ example: 'Horario compatible' }) message: string
}

export class QuoteGroupDto {
  @ApiProperty({ type: CartRestaurantDto }) restaurant: CartRestaurantDto
  @ApiProperty({ type: CartItemDto, isArray: true }) items: CartItemDto[]
  @ApiProperty({ example: '30000' }) subtotal: string
  @ApiProperty({ type: Number, nullable: true, example: 1.8, description: 'Línea recta (D-3)' })
  distanceKm: number | null
  @ApiProperty({ type: String, nullable: true, example: '4000', description: 'null = sin tarifa' })
  deliveryFee: string | null
  @ApiProperty({ example: '0', description: 'Descuento de Corrientazo en la comida' })
  foodDiscount: string
  @ApiProperty({ example: '400', description: 'Descuento de Corrientazo en el domicilio' })
  deliveryDiscount: string
  @ApiProperty({ type: String, isArray: true, example: ['Domicilio feliz'] })
  platformPromotionNames: string[]
  @ApiProperty({ example: '33600', description: 'subtotal + domicilio − descuentos' })
  total: string
  @ApiProperty({ type: QuoteAvailabilityDto }) availability: QuoteAvailabilityDto
  @ApiProperty({ description: 'Hay un domiciliario disponible para recoger (RN-06)' })
  courierAvailable: boolean
  @ApiProperty({ type: BlockerDto, isArray: true }) blockers: BlockerDto[]
}

export class QuoteAddressDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() label: string
  @ApiProperty() cityName: string
}

export class CartQuoteDto {
  @ApiProperty({ enum: ['ASAP', 'SCHEDULED'] }) mode: DeliveryMode
  @ApiProperty({ format: 'date-time', description: 'Momento evaluado (ahora o el programado)' })
  requestedFor: string
  @ApiProperty({ type: QuoteAddressDto, nullable: true }) address: QuoteAddressDto | null
  @ApiProperty({ type: QuoteGroupDto, isArray: true }) groups: QuoteGroupDto[]
  @ApiProperty({ example: '30000' }) foodSubtotal: string
  @ApiProperty({ example: '4000' }) deliveryTotal: string
  @ApiProperty({ example: '0', description: 'Descuentos de Corrientazo en comida' })
  foodDiscount: string
  @ApiProperty({ example: '400', description: 'Descuentos de Corrientazo en domicilio' })
  deliveryDiscount: string
  @ApiProperty({
    example: '33600',
    description: 'Lo que pagará el cliente: comida + domicilio − descuentos de Corrientazo',
  })
  total: string
  @ApiProperty() readyToConfirm: boolean
  @ApiProperty({ type: BlockerDto, nullable: true, description: 'Motivo principal' })
  blocker: BlockerDto | null
  @ApiProperty({ type: BlockerDto, isArray: true }) blockers: BlockerDto[]
}

// ---- Entrada ----

/**
 * Una línea nueva. Según `type`:
 * - PRODUCT: `productId` (se aplica sola su promoción vigente);
 * - PROMOTION: `promotionId` de una promoción independiente;
 * - CUSTOM_MEAL: `restaurantId`, `mealService` y `optionIds` (al menos una opción).
 * Los campos de otro tipo se rechazan. Nunca se recibe un precio.
 */
export class AddCartItemDto {
  @ApiProperty({ enum: CART_ITEM_TYPES })
  @IsIn(CART_ITEM_TYPES, { message: `type debe ser uno de: ${CART_ITEM_TYPES.join(', ')}.` })
  type: CartItemType

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'productId debe ser un identificador válido.' })
  productId?: string

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'promotionId debe ser un identificador válido.' })
  promotionId?: string

  @ApiPropertyOptional({ format: 'uuid', description: 'Solo CUSTOM_MEAL' })
  @IsOptional()
  @IsUUID('all', { message: 'restaurantId debe ser un identificador válido.' })
  restaurantId?: string

  @ApiPropertyOptional({ enum: MEAL_SERVICES, description: 'Solo CUSTOM_MEAL' })
  @IsOptional()
  @IsIn(MEAL_SERVICES, { message: `El servicio debe ser uno de: ${MEAL_SERVICES.join(', ')}.` })
  mealService?: MealService

  @ApiPropertyOptional({ type: String, isArray: true, description: 'Solo CUSTOM_MEAL' })
  @IsOptional()
  @IsArray({ message: 'optionIds debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Selecciona al menos una opción.' })
  @ArrayMaxSize(50, { message: 'Máximo 50 opciones.' })
  @ArrayUnique({ message: 'No repitas opciones.' })
  @IsUUID('all', { each: true, message: 'Cada opción debe ser un identificador válido.' })
  optionIds?: string[]

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @IsInt({ message: 'La cantidad debe ser un número entero.' })
  @Min(1, { message: 'La cantidad debe ser al menos 1.' })
  @Max(MAX_QUANTITY, { message: `La cantidad máxima es ${MAX_QUANTITY}.` })
  quantity?: number

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, { message: 'La nota admite máximo 300 caracteres.' })
  note?: string
}

export class UpdateCartItemDto {
  @ApiPropertyOptional({ minimum: 1, description: 'Para quitar la línea, DELETE' })
  @ValidateIf((dto: UpdateCartItemDto) => dto.quantity !== undefined)
  @IsInt({ message: 'La cantidad debe ser un número entero.' })
  @Min(1, { message: 'La cantidad debe ser al menos 1 (para quitarlo, elimínalo).' })
  @Max(MAX_QUANTITY, { message: `La cantidad máxima es ${MAX_QUANTITY}.` })
  quantity?: number

  @ApiPropertyOptional({ maxLength: 300, description: 'Nota para el restaurante' })
  @ValidateIf((dto: UpdateCartItemDto) => dto.note !== undefined)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(300, { message: 'La nota admite máximo 300 caracteres.' })
  note?: string
}

export const DELIVERY_MODES = ['ASAP', 'SCHEDULED'] as const
export type DeliveryMode = (typeof DELIVERY_MODES)[number]

export class CartQuoteQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Dirección propia; sin ella, ADDRESS_REQUIRED',
  })
  @IsOptional()
  @IsUUID('all', { message: 'addressId debe ser un identificador válido.' })
  addressId?: string

  @ApiPropertyOptional({ enum: DELIVERY_MODES, default: 'ASAP' })
  @IsOptional()
  @IsIn(DELIVERY_MODES, { message: 'mode debe ser ASAP o SCHEDULED.' })
  mode?: DeliveryMode

  @ApiPropertyOptional({
    format: 'date-time',
    example: '2026-12-26T12:30:00-05:00',
    description: 'Obligatorio con SCHEDULED; no se permite con ASAP',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Selecciona una fecha y una hora válidas.' })
  requestedFor?: string
}
