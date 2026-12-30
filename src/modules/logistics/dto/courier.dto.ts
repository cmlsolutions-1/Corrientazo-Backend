import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { HousingDetailsDto } from '../../customer-account/dto/housing.dto.js'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { ORDER_STATUSES, type OrderStatus } from '../../ordering/entities/customer-order.entity.js'
import { VEHICLE_TYPES, type VehicleType } from '../entities/courier.entity.js'
import { INCIDENT_TYPES, type IncidentType } from '../entities/courier-incident.entity.js'
import {
  ASSIGNMENT_STATUSES,
  type AssignmentStatus,
  FAILURE_REASONS,
  type FailureReason,
} from '../entities/delivery.entity.js'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

// ---- Salida ----

export class NamedRefDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
}

/** Solo el nombre de la persona (cliente de la entrega). */
export class PersonNameDto {
  @ApiProperty({ example: 'Camila Ramírez' }) name: string
}

export class DeliveryCustomerDto extends PersonNameDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3001234567',
    description:
      'Solo en GET /courier/me/deliveries/:orderId mientras el pedido va EN_CAMINO (botón ' +
      '"Llamar al cliente"); null en listas, en el historial y fuera de esa ventana',
  })
  phone: string | null
}

export class CourierIncidentDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: INCIDENT_TYPES }) type: IncidentType
  @ApiProperty({ example: 'Avería del vehículo' }) typeLabel: string
  @ApiProperty() note: string
  @ApiProperty({ format: 'date-time' }) reportedAt: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) resolvedAt: string | null
}

export class CourierIncidentPageDto {
  @ApiProperty({ type: CourierIncidentDto, isArray: true }) items: CourierIncidentDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

/** Perfil del domiciliario (`/domiciliario`, pestaña de perfil y estado). */
export class CourierProfileDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Juan David' }) name: string
  @ApiProperty() email: string
  @ApiProperty({ example: '3000000001' }) phone: string
  @ApiProperty({ type: NamedRefDto }) city: NamedRefDto
  @ApiProperty({ type: NamedRefDto, nullable: true, description: 'null = independiente' })
  company: NamedRefDto | null
  @ApiProperty({ enum: VEHICLE_TYPES, nullable: true }) vehicleType: VehicleType | null
  @ApiProperty({ type: String, nullable: true }) vehiclePlate: string | null
  @ApiProperty() available: boolean
  @ApiProperty({ example: '10.00', description: 'Comisión de Corrientazo sobre el domicilio' })
  serviceCommissionPct: string
  @ApiProperty({ type: CourierIncidentDto, nullable: true }) openIncident: CourierIncidentDto | null
  @ApiProperty({ description: 'Pedidos activos asignados' }) activeDeliveries: number
  @ApiProperty({ description: 'Hay una posición compartida guardada' }) sharingLocation: boolean
}

export class DeliveryRestaurantDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty({ description: 'Dirección operativa (solo el domiciliario asignado)' })
  address: string
  @ApiProperty({ example: '4.533900' }) latitude: string
  @ApiProperty({ example: '-75.681100' }) longitude: string
}

export class DeliveryDestinationDto extends HousingDetailsDto {
  @ApiProperty({ example: 'Casa' }) label: string
  @ApiProperty() addressLine: string
  @ApiProperty() sector: string
  @ApiProperty() reference: string
  @ApiProperty({ type: String, nullable: true }) latitude: string | null
  @ApiProperty({ type: String, nullable: true }) longitude: string | null
}

/** Un servicio en la ruta del domiciliario. **Sin tokens QR**: los escanea, no los recibe. */
export class CourierDeliveryDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus
  @ApiProperty() statusLabel: string
  @ApiProperty({ enum: ASSIGNMENT_STATUSES }) assignmentStatus: AssignmentStatus
  @ApiProperty({ type: DeliveryRestaurantDto }) restaurant: DeliveryRestaurantDto
  @ApiProperty({ type: DeliveryDestinationDto }) destination: DeliveryDestinationDto
  @ApiProperty({ type: DeliveryCustomerDto }) customer: DeliveryCustomerDto
  @ApiProperty({ example: '2.35' }) distanceKm: string
  @ApiProperty({ example: 3 }) itemCount: number
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) scheduledFor: string | null
  @ApiProperty({ example: '4000' }) deliveryFee: string
  @ApiProperty({ example: '10.00' }) deliveryCommissionPct: string
  @ApiProperty({ example: '400' }) deliveryCommission: string
  @ApiProperty({ example: '3600' }) courierNet: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) assignedAt: string | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) acceptedAt: string | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) deliveredAt: string | null
  @ApiProperty({ enum: FAILURE_REASONS, nullable: true }) failureReason: FailureReason | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class CourierDeliveryPageDto {
  @ApiProperty({ type: CourierDeliveryDto, isArray: true }) items: CourierDeliveryDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class CourierLocationDto {
  @ApiProperty({ example: 4.5362 }) latitude: number
  @ApiProperty({ example: -75.6788 }) longitude: number
  @ApiProperty({ type: Number, nullable: true, example: 12.5 }) accuracy: number | null
  @ApiProperty({ format: 'date-time' }) at: string
}

// ---- Entrada ----

export class AvailabilityDto {
  @ApiProperty({ description: 'true = en línea (recibe asignaciones)' })
  @IsBoolean({ message: 'available debe ser true o false.' })
  available: boolean
}

export const DELIVERY_SCOPES = ['active', 'history'] as const
export type DeliveryScope = (typeof DELIVERY_SCOPES)[number]

export class CourierDeliveriesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: DELIVERY_SCOPES,
    default: 'active',
    description: 'active: ruta (FIFO); history: entregados y no recibidos (del más reciente)',
  })
  @IsOptional()
  @IsIn(DELIVERY_SCOPES, { message: 'scope debe ser active o history.' })
  scope?: DeliveryScope
}

export class QrScanDto {
  @ApiProperty({ example: 'corrientazo:v1:pickup:<orderId>:<token>' })
  @IsString({ message: 'Escanea el QR del pedido.' })
  @MaxLength(200, { message: 'Este QR no es válido o no pertenece a este pedido.' })
  qr: string
}

export const NAVIGATION_PROVIDERS = ['GOOGLE_MAPS', 'WAZE'] as const
export type NavigationProvider = (typeof NAVIGATION_PROVIDERS)[number]
export const NAVIGATION_PROVIDER_LABEL: Record<NavigationProvider, string> = {
  GOOGLE_MAPS: 'Google Maps',
  WAZE: 'Waze',
}

export class NavigationDto {
  @ApiProperty({ enum: NAVIGATION_PROVIDERS })
  @IsIn(NAVIGATION_PROVIDERS, { message: 'provider debe ser GOOGLE_MAPS o WAZE.' })
  provider: NavigationProvider
}

export class FailDeliveryDto {
  @ApiProperty({ enum: FAILURE_REASONS, description: 'Motivo de la entrega no completada' })
  @IsIn(FAILURE_REASONS, { message: 'Elige el motivo de la entrega no completada.' })
  reason: FailureReason
}

export class ReportIncidentDto {
  @ApiProperty({ enum: INCIDENT_TYPES })
  @IsIn(INCIDENT_TYPES, { message: 'Elige el tipo de novedad.' })
  type: IncidentType

  @ApiProperty({ minLength: 5, maxLength: 1000, example: 'Se pinchó la llanta trasera.' })
  @Transform(trim)
  @IsString({ message: 'Explica brevemente qué ocurrió (mínimo 5 caracteres).' })
  @MinLength(5, { message: 'Explica brevemente qué ocurrió (mínimo 5 caracteres).' })
  @MaxLength(1000, { message: 'La descripción admite máximo 1000 caracteres.' })
  note: string
}

/** D-5: motivo del rechazo de una asignación (antes de aceptarla). */
export class RejectAssignmentDto {
  @ApiProperty({ minLength: 3, maxLength: 300, example: 'Estoy lejos del restaurante.' })
  @Transform(trim)
  @IsString({ message: 'Cuéntanos por qué no puedes tomar el pedido (mínimo 3 caracteres).' })
  @MinLength(3, { message: 'Cuéntanos por qué no puedes tomar el pedido (mínimo 3 caracteres).' })
  @MaxLength(300, { message: 'El motivo admite máximo 300 caracteres.' })
  reason: string
}

/** Posición del GPS del teléfono (`CourierPosition` de lib/tracking.ts). */
export class LocationDto {
  @ApiProperty({ example: 4.5362 })
  @IsNumber({}, { message: 'La latitud debe ser un número.' })
  @Min(-90, { message: 'La latitud debe estar entre -90 y 90.' })
  @Max(90, { message: 'La latitud debe estar entre -90 y 90.' })
  latitude: number

  @ApiProperty({ example: -75.6788 })
  @IsNumber({}, { message: 'La longitud debe ser un número.' })
  @Min(-180, { message: 'La longitud debe estar entre -180 y 180.' })
  @Max(180, { message: 'La longitud debe estar entre -180 y 180.' })
  longitude: number

  @ApiPropertyOptional({ example: 12.5, description: 'Precisión en metros' })
  @IsOptional()
  @IsNumber({}, { message: 'La precisión debe ser un número de metros.' })
  @Min(0, { message: 'La precisión no puede ser negativa.' })
  @Max(99_999, { message: 'La precisión es demasiado grande.' })
  accuracy?: number

  @ApiProperty({ format: 'date-time', description: 'Momento de la lectura del GPS' })
  @IsDateString({}, { message: 'at debe ser una fecha ISO 8601.' })
  at: string
}
