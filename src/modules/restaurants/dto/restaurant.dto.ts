import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsUUID, Max, Min, ValidateIf } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { CityDto } from '../../territory/dto/city.dto.js'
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

  static from(
    restaurant: Restaurant & { city: NonNullable<Restaurant['city']> },
    rating: RatingSummaryDto,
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
  ): RestaurantProfileDto {
    return {
      ...PublicRestaurantDto.from(restaurant, rating),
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

/**
 * Reglas de programación: lo único que el frontend deja editar al restaurante
 * (`service-schedule-panel.tsx`). Nombre, descripción, dirección, ciudad, estado y comisión no
 * están aquí: `forbidNonWhitelisted` los rechaza.
 */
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
