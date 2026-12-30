import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { EmailField, FULL_NAME_MESSAGE } from '../../identity/dto/auth.dto.js'
import { ORDER_STATUSES, type OrderStatus } from '../../ordering/entities/customer-order.entity.js'
import { VEHICLE_TYPES, type VehicleType } from '../entities/courier.entity.js'
import {
  ASSIGNMENT_STATUSES,
  type AssignmentStatus,
  FAILURE_REASONS,
  type FailureReason,
} from '../entities/delivery.entity.js'
import { CourierIncidentDto, NamedRefDto, PersonNameDto } from './courier.dto.js'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)
const emptyToNull = ({ value }: { value: unknown }) => {
  const trimmed = typeof value === 'string' ? value.trim() : value
  return trimmed === '' ? null : trimmed
}
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value

// ---- Empresas de domiciliarios ----

export class CourierCompanyDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Rápidos del Eje' }) name: string
  @ApiProperty({ type: String, nullable: true, description: 'NIT' }) taxId: string | null
  @ApiProperty({ type: String, nullable: true }) phone: string | null
  @ApiProperty() active: boolean
  @ApiProperty({ description: 'Domiciliarios vinculados' }) courierCount: number
}

export class CourierCompanyPageDto {
  @ApiProperty({ type: CourierCompanyDto, isArray: true }) items: CourierCompanyDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

const COMPANY_NAME_MESSAGE = 'Ingresa el nombre de la empresa (mínimo 3 caracteres).'

class CourierCompanyContactDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: '900123456-7' })
  @Transform(emptyToNull)
  @ValidateIf((dto: CourierCompanyContactDto) => dto.taxId !== undefined && dto.taxId !== null)
  @IsString({ message: 'El NIT debe ser texto.' })
  @MaxLength(20, { message: 'El NIT admite máximo 20 caracteres.' })
  taxId?: string | null

  @ApiPropertyOptional({ type: String, nullable: true, example: '6067400000' })
  @Transform(emptyToNull)
  @ValidateIf((dto: CourierCompanyContactDto) => dto.phone !== undefined && dto.phone !== null)
  @IsString({ message: 'El teléfono debe ser texto.' })
  @MaxLength(20, { message: 'El teléfono admite máximo 20 caracteres.' })
  phone?: string | null
}

export class CreateCourierCompanyDto extends CourierCompanyContactDto {
  @ApiProperty({ example: 'Rápidos del Eje', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: COMPANY_NAME_MESSAGE })
  @MinLength(3, { message: COMPANY_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name: string
}

export class UpdateCourierCompanyDto extends CourierCompanyContactDto {
  @ApiPropertyOptional({ example: 'Rápidos del Eje', minLength: 3, maxLength: 120 })
  @ValidateIf((dto: UpdateCourierCompanyDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: COMPANY_NAME_MESSAGE })
  @MinLength(3, { message: COMPANY_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name?: string

  @ApiPropertyOptional({ description: 'false = la empresa deja de operar' })
  @IsOptional()
  @IsBoolean({ message: 'active debe ser true o false.' })
  active?: boolean
}

// ---- Domiciliarios ----

export class AdminCourierUserDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty() email: string
  @ApiProperty({ description: 'Cuenta activa' }) active: boolean
}

export class AdminCourierDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ type: AdminCourierUserDto }) user: AdminCourierUserDto
  @ApiProperty() phone: string
  @ApiProperty({ type: NamedRefDto }) city: NamedRefDto
  @ApiProperty({ type: NamedRefDto, nullable: true, description: 'null = independiente' })
  company: NamedRefDto | null
  @ApiProperty({ enum: VEHICLE_TYPES, nullable: true }) vehicleType: VehicleType | null
  @ApiProperty({ type: String, nullable: true }) vehiclePlate: string | null
  @ApiProperty() available: boolean
  @ApiProperty({ example: '10.00' }) serviceCommissionPct: string
  @ApiProperty({ type: CourierIncidentDto, nullable: true }) openIncident: CourierIncidentDto | null
  @ApiProperty({ description: 'Pedidos activos asignados' }) activeDeliveries: number
  @ApiProperty({
    description:
      'Se le pueden asignar pedidos de su ciudad: disponible, sin novedad y activo (D-8)',
  })
  assignable: boolean
}

export class AdminCourierPageDto {
  @ApiProperty({ type: AdminCourierDto, isArray: true }) items: AdminCourierDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class AdminCouriersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'available debe ser true o false.' })
  available?: boolean
}

export class UpdateCourierDto {
  @ApiPropertyOptional({ example: '3001234567', maxLength: 20 })
  @ValidateIf((dto: UpdateCourierDto) => dto.phone !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el teléfono del domiciliario.' })
  @MinLength(7, { message: 'Ingresa el teléfono del domiciliario (mínimo 7 dígitos).' })
  @MaxLength(20, { message: 'El teléfono admite máximo 20 caracteres.' })
  phone?: string

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Empresa de GET /admin/courier-companies; null = independiente',
  })
  @ValidateIf((dto: UpdateCourierDto) => dto.companyId !== undefined && dto.companyId !== null)
  @IsUUID('all', { message: 'Elige una empresa válida.' })
  companyId?: string | null

  @ApiPropertyOptional({ enum: VEHICLE_TYPES, nullable: true })
  @ValidateIf((dto: UpdateCourierDto) => dto.vehicleType !== undefined && dto.vehicleType !== null)
  @IsIn(VEHICLE_TYPES, { message: 'El vehículo debe ser MOTORCYCLE, BICYCLE o CAR.' })
  vehicleType?: VehicleType | null

  @ApiPropertyOptional({ type: String, nullable: true, example: 'ABC12D', maxLength: 10 })
  @Transform(emptyToNull)
  @ValidateIf(
    (dto: UpdateCourierDto) => dto.vehiclePlate !== undefined && dto.vehiclePlate !== null,
  )
  @IsString({ message: 'La placa debe ser texto.' })
  @MaxLength(10, { message: 'La placa admite máximo 10 caracteres.' })
  vehiclePlate?: string | null

  @ApiPropertyOptional({
    example: 12,
    minimum: 0,
    maximum: 100,
    description: 'Comisión de Corrientazo, %: aplica solo a pedidos que se le asignen después',
  })
  @ValidateIf((dto: UpdateCourierDto) => dto.serviceCommissionPct !== undefined)
  @IsNumber(
    { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false },
    { message: 'La comisión debe estar entre 0 y 100.' },
  )
  @Min(0, { message: 'La comisión debe estar entre 0 y 100.' })
  @Max(100, { message: 'La comisión debe estar entre 0 y 100.' })
  serviceCommissionPct?: number

  @ApiPropertyOptional({ description: 'Conectar o desconectar (no con una novedad abierta)' })
  @IsOptional()
  @IsBoolean({ message: 'available debe ser true o false.' })
  available?: boolean
}

/**
 * Alta de domiciliario (hallazgo 47: teléfono obligatorio y empresa de una lista). Crea el usuario
 * COURIER con la invitación de la Fase 1 (sin contraseña) y el perfil con la comisión por defecto
 * vigente de su ciudad. Nace fuera de línea.
 */
export class CreateCourierDto extends EmailField {
  @ApiProperty({ example: 'Juan David', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  fullName: string

  @ApiProperty({ example: '3001234567', maxLength: 20 })
  @Transform(trim)
  @IsString({ message: 'Ingresa el teléfono del domiciliario.' })
  @MinLength(7, { message: 'Ingresa el teléfono del domiciliario (mínimo 7 dígitos).' })
  @MaxLength(20, { message: 'El teléfono admite máximo 20 caracteres.' })
  phone: string

  @ApiProperty({ format: 'uuid', description: 'Ciudad de GET /v1/cities' })
  @IsUUID('all', { message: 'Elige una ciudad válida.' })
  cityId: string

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((dto: CreateCourierDto) => dto.companyId !== undefined && dto.companyId !== null)
  @IsUUID('all', { message: 'Elige una empresa válida.' })
  companyId?: string | null

  @ApiPropertyOptional({ enum: VEHICLE_TYPES, nullable: true })
  @ValidateIf((dto: CreateCourierDto) => dto.vehicleType !== undefined && dto.vehicleType !== null)
  @IsIn(VEHICLE_TYPES, { message: 'El vehículo debe ser MOTORCYCLE, BICYCLE o CAR.' })
  vehicleType?: VehicleType | null

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 10 })
  @Transform(emptyToNull)
  @ValidateIf(
    (dto: CreateCourierDto) => dto.vehiclePlate !== undefined && dto.vehiclePlate !== null,
  )
  @IsString({ message: 'La placa debe ser texto.' })
  @MaxLength(10, { message: 'La placa admite máximo 10 caracteres.' })
  vehiclePlate?: string | null
}

// ---- Asignación ----

export class AssignCourierDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Domiciliario a asignar; null retira la asignación',
  })
  @ValidateIf((dto: AssignCourierDto) => dto.courierId !== null)
  @IsUUID('all', { message: 'courierId debe ser un identificador válido o null.' })
  courierId: string | null
}

export class AdminOrderDeliveryDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty() orderNumber: string
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus
  @ApiProperty({ enum: ASSIGNMENT_STATUSES }) assignmentStatus: AssignmentStatus
  @ApiProperty({ type: NamedRefDto, nullable: true }) courier: NamedRefDto | null
  @ApiProperty({ example: '10.00' }) deliveryCommissionPct: string
  @ApiProperty({ example: '400' }) deliveryCommission: string
  @ApiProperty({ example: '3600' }) courierNet: string
}

/** D-5: un rechazo de asignación (constancia para el superadmin). */
export class AssignmentRejectionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ type: NamedRefDto, description: 'Domiciliario que rechazó' }) courier: NamedRefDto
  @ApiProperty({ example: 'Estoy lejos del restaurante.' }) reason: string
  @ApiProperty({ format: 'date-time' }) rejectedAt: string
}

// ---- Entregas no completadas (D-4) ----

export const FAILURE_STATUSES = ['OPEN', 'RESOLVED'] as const
export type FailureStatus = (typeof FAILURE_STATUSES)[number]

export class DeliveryFailuresQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: FAILURE_STATUSES, default: 'OPEN' })
  @IsOptional()
  @IsIn(FAILURE_STATUSES, { message: 'status debe ser OPEN o RESOLVED.' })
  status?: FailureStatus
}

export class DeliveryFailureDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty() orderNumber: string
  @ApiProperty({ type: NamedRefDto }) restaurant: NamedRefDto
  @ApiProperty({ type: NamedRefDto, nullable: true }) courier: NamedRefDto | null
  @ApiProperty({ type: PersonNameDto }) customer: PersonNameDto
  @ApiProperty({ enum: FAILURE_REASONS }) reason: FailureReason
  @ApiProperty() reasonLabel: string
  @ApiProperty({ format: 'date-time' }) failedAt: string
  @ApiProperty({ description: 'Pendiente de revisión del admin' }) pendingReview: boolean
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) resolvedAt: string | null
  @ApiProperty({ type: String, nullable: true }) resolutionNote: string | null
  @ApiProperty({ example: '33600' }) total: string
}

export class DeliveryFailurePageDto {
  @ApiProperty({ type: DeliveryFailureDto, isArray: true }) items: DeliveryFailureDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class ResolveDeliveryFailureDto {
  @ApiProperty({ maxLength: 1000, description: 'Qué se decidió (solo queda registrado)' })
  @Transform(trim)
  @IsString({ message: 'Describe cómo se resolvió el caso.' })
  @IsNotEmpty({ message: 'Describe cómo se resolvió el caso.' })
  @MaxLength(1000, { message: 'La nota admite máximo 1000 caracteres.' })
  note: string
}
