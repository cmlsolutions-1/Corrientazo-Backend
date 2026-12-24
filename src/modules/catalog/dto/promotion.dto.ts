import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  MEAL_SERVICES,
  type MealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { DATE_PATTERN, ImageUrlField, MoneyField, RestaurantRefDto, trim } from './common.dto.js'

const DATE_MESSAGE = 'Usa una fecha con formato AAAA-MM-DD.'
const MEAL_SERVICE_MESSAGE = `El servicio debe ser uno de: ${MEAL_SERVICES.join(', ')}.`

export type PromotionKind = 'PRODUCT' | 'STANDALONE'

function DateField(): PropertyDecorator {
  return (target, key) => {
    Matches(DATE_PATTERN, { message: DATE_MESSAGE })(target, key)
    IsISO8601({ strict: true }, { message: DATE_MESSAGE })(target, key)
  }
}

// ---- Salida ----

/** Promoción tal como la ve su restaurante. */
export class OwnPromotionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: ['PRODUCT', 'STANDALONE'] }) kind: PromotionKind
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) productId: string | null
  @ApiProperty() name: string
  @ApiProperty({ type: String, nullable: true, description: 'Solo independientes' })
  description: string | null
  @ApiProperty({ type: String, nullable: true, description: 'Solo independientes' })
  imageUrl: string | null
  @ApiProperty({ enum: MEAL_SERVICES, nullable: true, description: 'Solo independientes' })
  mealService: MealService | null
  @ApiProperty({ type: String, nullable: true, description: 'Solo independientes (COP)' })
  originalPrice: string | null
  @ApiProperty({ example: '15900' }) promoPrice: string
  @ApiProperty({ format: 'date' }) startsOn: string
  @ApiProperty({ format: 'date' }) endsOn: string
  @ApiProperty({ description: 'false = pausada' }) active: boolean
  @ApiProperty({ description: 'Activa y vigente hoy (Bogotá)' }) current: boolean
}

/**
 * "Promociones para hoy". Para una promoción ligada, descripción, imagen, servicio y precio
 * original son los del producto (hereda sus datos, RN-24).
 */
export class CurrentPromotionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ enum: ['PRODUCT', 'STANDALONE'] }) kind: PromotionKind
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) productId: string | null
  @ApiProperty() name: string
  @ApiProperty() description: string
  @ApiProperty({ type: String, nullable: true }) imageUrl: string | null
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ example: '19000' }) originalPrice: string
  @ApiProperty({ example: '15900' }) promoPrice: string
  @ApiProperty({ format: 'date' }) startsOn: string
  @ApiProperty({ format: 'date' }) endsOn: string
  @ApiProperty({ type: RestaurantRefDto }) restaurant: RestaurantRefDto
}

export class CurrentPromotionPageDto {
  @ApiProperty({ type: CurrentPromotionDto, isArray: true }) items: CurrentPromotionDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class OwnPromotionPageDto {
  @ApiProperty({ type: OwnPromotionDto, isArray: true }) items: OwnPromotionDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

// ---- Entrada ----

export class CurrentPromotionsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string
}

/**
 * Edición de una promoción. `description`, `imageUrl`, `mealService` y `originalPrice` solo
 * aplican a las independientes: en una ligada los hereda del producto y se rechazan.
 */
export class UpdatePromotionDto {
  @ApiPropertyOptional({ example: 'Almuerzo casero del día' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el nombre de la promoción.' })
  @IsNotEmpty({ message: 'Ingresa el nombre de la promoción.' })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name?: string

  @ApiPropertyOptional({ type: Number, example: 15900, description: 'COP, entero' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.promoPrice !== undefined)
  @MoneyField('El precio promocional')
  promoPrice?: number

  @ApiPropertyOptional({ format: 'date', example: '2026-12-24' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.startsOn !== undefined)
  @DateField()
  startsOn?: string

  @ApiPropertyOptional({ format: 'date', example: '2026-12-31' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.endsOn !== undefined)
  @DateField()
  endsOn?: string

  @ApiPropertyOptional({ description: 'false = pausar' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.active !== undefined)
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean

  @ApiPropertyOptional({ description: 'Solo independientes' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.description !== undefined)
  @Transform(trim)
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(1000, { message: 'La descripción admite máximo 1000 caracteres.' })
  description?: string

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Solo independientes' })
  @IsOptional()
  @ImageUrlField()
  imageUrl?: string | null

  @ApiPropertyOptional({ enum: MEAL_SERVICES, description: 'Solo independientes' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.mealService !== undefined)
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService?: MealService

  @ApiPropertyOptional({ type: Number, example: 19000, description: 'Solo independientes' })
  @ValidateIf((dto: UpdatePromotionDto) => dto.originalPrice !== undefined)
  @MoneyField('El precio original')
  originalPrice?: number
}

/**
 * Creación. Con `productId` es una promoción ligada (máximo una por producto); sin él, una
 * independiente, que además exige `description`, `mealService` y `originalPrice`.
 * `name`, `promoPrice`, `startsOn` y `endsOn` son obligatorios siempre (se exigen en el servicio).
 */
export class CreatePromotionDto extends UpdatePromotionDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Producto propio a promocionar' })
  @IsOptional()
  @IsUUID('all', { message: 'productId debe ser un identificador válido.' })
  productId?: string
}
