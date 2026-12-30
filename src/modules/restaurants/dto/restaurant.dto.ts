import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  IsDefined,
  IsInt,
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
import { ImageUrlField, trim } from '../../catalog/dto/common.dto.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { CityDto } from '../../territory/dto/city.dto.js'
import { MEAL_SERVICES, type MealService } from '../entities/restaurant-meal-service.entity.js'
import type { Restaurant } from '../entities/restaurant.entity.js'
import { RatingSummaryDto } from './rating.dto.js'

const SMALLINT_MAX = 32767

/**
 * Proyección pública (catálogo). No incluye la dirección operativa ni las coordenadas (que la
 * ubican con exactitud), ni datos internos como la comisión o la capacidad por franja.
 */
export class PublicRestaurantDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'cocina-dona-maria' }) slug: string
  @ApiProperty() name: string
  @ApiProperty() description: string
  @ApiProperty({ description: 'Ubicación pública aproximada', example: 'La Castellana' })
  publicSector: string
  @ApiProperty({ type: String, nullable: true }) imageUrl: string | null
  @ApiProperty({ type: CityDto }) city: CityDto
  @ApiProperty({ description: 'false = suspendido: "Restaurante cerrado"' }) active: boolean
  @ApiProperty({ description: 'Anticipación mínima para programar (minutos)' })
  minNoticeMinutes: number
  @ApiProperty({ description: 'Días máximos para programar' }) maxScheduleDays: number
  @ApiProperty({ type: RatingSummaryDto, description: 'De las reseñas visibles' })
  rating: RatingSummaryDto
  @ApiProperty({
    enum: MEAL_SERVICES,
    isArray: true,
    example: ['LUNCH'],
    description:
      'Servicios que el restaurante tiene activos, en orden (desayuno, almuerzo, cena). El menú ' +
      'al gusto público solo trae opciones de estos (D-29); los horarios los evalúa la cotización',
  })
  activeMealServices: MealService[]

  static from(
    restaurant: Restaurant & { city: NonNullable<Restaurant['city']> },
    rating: RatingSummaryDto,
    activeMealServices: MealService[],
  ): PublicRestaurantDto {
    return {
      id: restaurant.id,
      slug: restaurant.slug,
      name: restaurant.name,
      description: restaurant.description,
      publicSector: restaurant.publicSector,
      imageUrl: restaurant.imageUrl,
      city: CityDto.from(restaurant.city),
      active: restaurant.active,
      minNoticeMinutes: restaurant.minNoticeMinutes,
      maxScheduleDays: restaurant.maxScheduleDays,
      rating,
      activeMealServices,
    }
  }
}

/** Perfil completo para el propio restaurante (`/restaurant/me`). */
export class RestaurantProfileDto extends PublicRestaurantDto {
  @ApiProperty() operationalAddress: string
  @ApiProperty({ example: '4.533900' }) latitude: string
  @ApiProperty({ example: '-75.681100' }) longitude: string
  @ApiProperty({ type: Number, nullable: true, description: 'Se guarda; no se aplica (6A)' })
  capacityPerSlot: number | null
  @ApiProperty({ example: '15.00', description: 'Solo lectura: la fija Corrientazo' })
  serviceCommissionPct: string
  @ApiProperty({ format: 'date-time' }) updatedAt: string

  static override from(
    restaurant: Restaurant & { city: NonNullable<Restaurant['city']> },
    rating: RatingSummaryDto,
    activeMealServices: MealService[],
  ): RestaurantProfileDto {
    return {
      ...PublicRestaurantDto.from(restaurant, rating, activeMealServices),
      operationalAddress: restaurant.operationalAddress,
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      capacityPerSlot: restaurant.capacityPerSlot,
      serviceCommissionPct: restaurant.serviceCommissionPct,
      updatedAt: restaurant.updatedAt.toISOString(),
    }
  }
}

export class RestaurantPageDto {
  @ApiProperty({ type: PublicRestaurantDto, isArray: true }) items: PublicRestaurantDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class ListRestaurantsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Filtra por ciudad' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string
}

/** Reglas de programación (`service-schedule-panel.tsx`). */
export class UpdateRestaurantRulesDto {
  @ApiPropertyOptional({ minimum: 0, example: 35 })
  @ValidateIf((dto: UpdateRestaurantRulesDto) => dto.minNoticeMinutes !== undefined)
  @Type(() => Number)
  @IsInt({ message: 'La anticipación mínima debe ser un número entero de minutos.' })
  @Min(0, { message: 'La anticipación mínima no puede ser negativa.' })
  @Max(SMALLINT_MAX, { message: 'La anticipación mínima es demasiado grande.' })
  minNoticeMinutes?: number

  @ApiPropertyOptional({ minimum: 1, maximum: 30, example: 7 })
  @ValidateIf((dto: UpdateRestaurantRulesDto) => dto.maxScheduleDays !== undefined)
  @Type(() => Number)
  @IsInt({ message: 'El máximo programable debe ser un número entero de días.' })
  @Min(1, { message: 'El máximo programable debe estar entre 1 y 30 días.' })
  @Max(30, { message: 'El máximo programable debe estar entre 1 y 30 días.' })
  maxScheduleDays?: number

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, example: 18 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'La capacidad por franja debe ser un número entero de pedidos.' })
  @Min(1, { message: 'La capacidad por franja debe ser mayor que 0.' })
  @Max(SMALLINT_MAX, { message: 'La capacidad por franja es demasiado grande.' })
  capacityPerSlot?: number | null
}

const REQUIRED_MESSAGE = 'Completa los campos obligatorios.'
const COORDINATES_MESSAGE = 'Envía la latitud y la longitud juntas.'

/**
 * Perfil editable por el propio restaurante (hallazgo 26: el frontend solo lo mostraba). La
 * ciudad, el estado, la comisión y el slug son del admin: `forbidNonWhitelisted` los rechaza, y
 * renombrar no cambia el slug (D-30, provisional).
 */
export class UpdateRestaurantProfileDto extends UpdateRestaurantRulesDto {
  @ApiPropertyOptional({ example: 'Cocina de Doña María', minLength: 3, maxLength: 120 })
  @ValidateIf((dto: UpdateRestaurantProfileDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name?: string

  @ApiPropertyOptional({ maxLength: 500 })
  @ValidateIf((dto: UpdateRestaurantProfileDto) => dto.description !== undefined)
  @Transform(trim)
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(500, { message: 'La descripción admite máximo 500 caracteres.' })
  description?: string

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'URL http(s) externa o `key` de POST /v1/restaurant/me/images/uploads (target RESTAURANT); ' +
      'null la quita',
  })
  @IsOptional()
  @ImageUrlField()
  imageUrl?: string | null

  @ApiPropertyOptional({ example: 'La Castellana', maxLength: 120, description: 'Pública' })
  @ValidateIf((dto: UpdateRestaurantProfileDto) => dto.publicSector !== undefined)
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(1, { message: 'Ingresa el sector.' })
  @MaxLength(120, { message: 'El sector admite máximo 120 caracteres.' })
  publicSector?: string

  @ApiPropertyOptional({ example: 'Cra. 14 #20-10', maxLength: 200, description: 'Privada' })
  @ValidateIf((dto: UpdateRestaurantProfileDto) => dto.operationalAddress !== undefined)
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(1, { message: 'Ingresa la dirección operativa.' })
  @MaxLength(200, { message: 'La dirección admite máximo 200 caracteres.' })
  operationalAddress?: string

  @ApiPropertyOptional({
    example: 4.5339,
    description: 'Con longitude (máx. 6 decimales). Cambia la distancia de los domicilios futuros.',
  })
  @ValidateIf(
    (dto: UpdateRestaurantProfileDto) => dto.latitude !== undefined || dto.longitude !== undefined,
  )
  @IsDefined({ message: COORDINATES_MESSAGE })
  @IsNumber(
    { maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false },
    { message: 'La latitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-90, { message: 'La latitud debe estar entre -90 y 90.' })
  @Max(90, { message: 'La latitud debe estar entre -90 y 90.' })
  latitude?: number

  @ApiPropertyOptional({ example: -75.6811, description: 'Con latitude' })
  @ValidateIf(
    (dto: UpdateRestaurantProfileDto) => dto.latitude !== undefined || dto.longitude !== undefined,
  )
  @IsDefined({ message: COORDINATES_MESSAGE })
  @IsNumber(
    { maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false },
    { message: 'La longitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-180, { message: 'La longitud debe estar entre -180 y 180.' })
  @Max(180, { message: 'La longitud debe estar entre -180 y 180.' })
  longitude?: number
}
