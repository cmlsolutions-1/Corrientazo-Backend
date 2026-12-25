import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { DATE_PATTERN, MAX_COP, trim } from '../../catalog/dto/common.dto.js'
import {
  PLATFORM_PROMOTION_KINDS,
  type PlatformPromotionKind,
} from '../entities/platform-promotion.entity.js'

const RULES_MESSAGE =
  'Revisa las comisiones y los tramos: kilómetros positivos y únicos, tarifas enteras no negativas.'
const PROMOTION_MESSAGE =
  'Completa el nombre, un porcentaje entre 1 y 100, y un rango de fechas válido.'
const DATE_MESSAGE = 'Usa una fecha con formato AAAA-MM-DD.'

function PercentField(min: number, message: string): PropertyDecorator {
  return (target, key) => {
    IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message })(
      target,
      key,
    )
    Min(min, { message })(target, key)
    Max(100, { message })(target, key)
  }
}

function DateField(): PropertyDecorator {
  return (target, key) => {
    Matches(DATE_PATTERN, { message: DATE_MESSAGE })(target, key)
    IsISO8601({ strict: true }, { message: DATE_MESSAGE })(target, key)
  }
}

function CityScopeField(): PropertyDecorator {
  return (target, key) => {
    ApiPropertyOptional({
      type: String,
      format: 'uuid',
      nullable: true,
      description: 'Ciudad de GET /v1/cities; sin valor = regla general',
    })(target, key)
    ValidateIf(
      (dto: { cityId?: string | null }) => dto.cityId !== undefined && dto.cityId !== null,
    )(target, key)
    IsUUID('all', { message: 'Elige una ciudad válida.' })(target, key)
  }
}

// ---- Comisiones por defecto ----

export class CommissionRuleDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'null = general' })
  cityId: string | null
  @ApiProperty({ example: '15.00' }) foodCommissionPct: string
  @ApiProperty({ example: '10.00' }) deliveryCommissionPct: string
  @ApiProperty({ format: 'date-time' }) effectiveFrom: string
  @ApiProperty({ description: 'Es la regla vigente de su alcance (general o de su ciudad)' })
  current: boolean
}

export class CommissionRulePageDto {
  @ApiProperty({ type: CommissionRuleDto, isArray: true }) items: CommissionRuleDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class CommissionRulesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Solo las reglas de esa ciudad' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string
}

/** Nueva regla por defecto: rige desde ahora para los proveedores y pedidos nuevos. */
export class CreateCommissionRuleDto {
  @CityScopeField()
  cityId?: string | null

  @ApiProperty({ example: 15, minimum: 0, maximum: 100, description: 'Restaurantes, %' })
  @PercentField(0, RULES_MESSAGE)
  foodCommissionPct: number

  @ApiProperty({ example: 10, minimum: 0, maximum: 100, description: 'Domiciliarios, %' })
  @PercentField(0, RULES_MESSAGE)
  deliveryCommissionPct: number
}

// ---- Tramos de la tarifa de domicilio ----

export class DeliveryFeeTierDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'null = general' })
  cityId: string | null
  @ApiProperty({ example: '3.00', description: 'Límite del tramo (incluido), km' }) maxKm: string
  @ApiProperty({ example: '4000', description: 'COP' }) fee: string
}

export class DeliveryFeeTierPageDto {
  @ApiProperty({ type: DeliveryFeeTierDto, isArray: true }) items: DeliveryFeeTierDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class DeliveryFeeTiersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Tramos propios de la ciudad; sin valor = generales',
  })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string
}

export class UpdateDeliveryFeeTierDto {
  @ApiPropertyOptional({ example: 3, description: 'km, positivo, hasta 2 decimales' })
  @ValidateIf((dto: UpdateDeliveryFeeTierDto) => dto.maxKm !== undefined)
  @IsNumber(
    { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false },
    { message: RULES_MESSAGE },
  )
  @Min(0.01, { message: RULES_MESSAGE })
  @Max(999.99, { message: RULES_MESSAGE })
  maxKm?: number

  @ApiPropertyOptional({ example: 4000, description: 'COP, entero ≥ 0' })
  @ValidateIf((dto: UpdateDeliveryFeeTierDto) => dto.fee !== undefined)
  @IsInt({ message: RULES_MESSAGE })
  @Min(0, { message: RULES_MESSAGE })
  @Max(MAX_COP, { message: RULES_MESSAGE })
  fee?: number
}

export class CreateDeliveryFeeTierDto {
  @CityScopeField()
  cityId?: string | null

  @ApiProperty({ example: 3, description: 'km, positivo, hasta 2 decimales' })
  @IsNumber(
    { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false },
    { message: RULES_MESSAGE },
  )
  @Min(0.01, { message: RULES_MESSAGE })
  @Max(999.99, { message: RULES_MESSAGE })
  maxKm: number

  @ApiProperty({ example: 4000, description: 'COP, entero ≥ 0' })
  @IsInt({ message: RULES_MESSAGE })
  @Min(0, { message: RULES_MESSAGE })
  @Max(MAX_COP, { message: RULES_MESSAGE })
  fee: number
}

// ---- Promociones de Corrientazo ----

export class PlatformPromotionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty({ enum: PLATFORM_PROMOTION_KINDS }) kind: PlatformPromotionKind
  @ApiProperty({ example: '10.00' }) percent: string
  @ApiProperty({ description: 'false = pausada' }) active: boolean
  @ApiProperty({ format: 'date' }) startsOn: string
  @ApiProperty({ format: 'date' }) endsOn: string
  @ApiProperty({ description: 'Activa y vigente hoy (Bogotá)' }) current: boolean
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class PlatformPromotionPageDto {
  @ApiProperty({ type: PlatformPromotionDto, isArray: true }) items: PlatformPromotionDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class UpdatePlatformPromotionDto {
  @ApiPropertyOptional({ example: 'Domicilio feliz', minLength: 3, maxLength: 80 })
  @ValidateIf((dto: UpdatePlatformPromotionDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: PROMOTION_MESSAGE })
  @MinLength(3, { message: PROMOTION_MESSAGE })
  @MaxLength(80, { message: 'El nombre admite máximo 80 caracteres.' })
  name?: string

  @ApiPropertyOptional({ enum: PLATFORM_PROMOTION_KINDS })
  @ValidateIf((dto: UpdatePlatformPromotionDto) => dto.kind !== undefined)
  @IsIn(PLATFORM_PROMOTION_KINDS, { message: 'El tipo debe ser FOOD o DELIVERY.' })
  kind?: PlatformPromotionKind

  @ApiPropertyOptional({ example: 10, description: 'Mayor que 0 y hasta 100' })
  @ValidateIf((dto: UpdatePlatformPromotionDto) => dto.percent !== undefined)
  @PercentField(0.01, PROMOTION_MESSAGE)
  percent?: number

  @ApiPropertyOptional({ format: 'date', example: '2026-12-24' })
  @ValidateIf((dto: UpdatePlatformPromotionDto) => dto.startsOn !== undefined)
  @DateField()
  startsOn?: string

  @ApiPropertyOptional({ format: 'date', example: '2026-12-31' })
  @ValidateIf((dto: UpdatePlatformPromotionDto) => dto.endsOn !== undefined)
  @DateField()
  endsOn?: string

  @ApiPropertyOptional({ description: 'false = pausar' })
  @IsOptional()
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean
}

export class CreatePlatformPromotionDto {
  @ApiProperty({ example: 'Domicilio feliz', minLength: 3, maxLength: 80 })
  @Transform(trim)
  @IsString({ message: PROMOTION_MESSAGE })
  @MinLength(3, { message: PROMOTION_MESSAGE })
  @MaxLength(80, { message: 'El nombre admite máximo 80 caracteres.' })
  name: string

  @ApiProperty({ enum: PLATFORM_PROMOTION_KINDS })
  @IsIn(PLATFORM_PROMOTION_KINDS, { message: 'El tipo debe ser FOOD o DELIVERY.' })
  kind: PlatformPromotionKind

  @ApiProperty({ example: 10, description: 'Mayor que 0 y hasta 100' })
  @PercentField(0.01, PROMOTION_MESSAGE)
  percent: number

  @ApiProperty({ format: 'date', example: '2026-12-24' })
  @DateField()
  startsOn: string

  @ApiProperty({ format: 'date', example: '2026-12-31' })
  @DateField()
  endsOn: string

  @ApiPropertyOptional({ default: true, description: 'false = nace pausada' })
  @IsOptional()
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean
}
