import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsEmail,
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
import { trim } from '../../catalog/dto/common.dto.js'
import { PayoutAccountDto } from '../../finance/dto/payout.dto.js'
import { EMAIL_MESSAGE, FULL_NAME_MESSAGE } from '../../identity/dto/auth.dto.js'

const REQUIRED_MESSAGE = 'Completa nombre, correo, ciudad y los datos operativos del restaurante.'
const COMMISSION_MESSAGE = 'La comisión debe estar entre 0 y 100.'
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value

export class AdminRestaurantOwnerDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty() email: string
  @ApiProperty({ description: 'false = cuenta suspendida' }) active: boolean
}

export class AdminCityRefDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Armenia' }) name: string
}

export class AdminRestaurantDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty() slug: string
  @ApiProperty({ type: AdminCityRefDto }) city: AdminCityRefDto
  @ApiProperty() publicSector: string
  @ApiProperty() operationalAddress: string
  @ApiProperty({ example: '4.536900' }) latitude: string
  @ApiProperty({ example: '-75.680300' }) longitude: string
  @ApiProperty({ description: 'false = suspendido ("Restaurante cerrado")' }) active: boolean
  @ApiProperty({ example: '15.00' }) serviceCommissionPct: string
  @ApiProperty({ type: AdminRestaurantOwnerDto }) owner: AdminRestaurantOwnerDto
  @ApiProperty({ type: PayoutAccountDto, nullable: true }) payoutAccount: PayoutAccountDto | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class AdminRestaurantPageDto {
  @ApiProperty({ type: AdminRestaurantDto, isArray: true }) items: AdminRestaurantDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class AdminRestaurantsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'active debe ser true o false.' })
  active?: boolean
}

/**
 * Alta de restaurante (RN-31, `AdminProviders`). Las coordenadas las marca el admin en el mapa
 * (D-3, sin geocodificación): no se copian de otro restaurante (hallazgo 48).
 */
export class CreateRestaurantDto {
  @ApiProperty({ example: 'Sazón de la Abuela', minLength: 3, maxLength: 120 })
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(3, { message: REQUIRED_MESSAGE })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name: string

  @ApiProperty({ example: 'sazon@corrientazo.demo', maxLength: 254 })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: EMAIL_MESSAGE })
  @MaxLength(254, { message: EMAIL_MESSAGE })
  email: string

  @ApiPropertyOptional({
    example: 'Rosa Gómez',
    description: 'Nombre de la persona de la cuenta; sin valor, el del restaurante',
  })
  @ValidateIf((dto: CreateRestaurantDto) => dto.ownerName !== undefined)
  @Transform(trim)
  @IsString({ message: FULL_NAME_MESSAGE })
  @MinLength(3, { message: FULL_NAME_MESSAGE })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  ownerName?: string

  @ApiProperty({ format: 'uuid', description: 'Ciudad de GET /v1/cities' })
  @IsUUID('all', { message: REQUIRED_MESSAGE })
  cityId: string

  @ApiProperty({ example: 'Centro', maxLength: 120, description: 'Ubicación pública aproximada' })
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(1, { message: REQUIRED_MESSAGE })
  @MaxLength(120, { message: 'El sector admite máximo 120 caracteres.' })
  publicSector: string

  @ApiProperty({ example: 'Cra. 14 #20-10', maxLength: 200, description: 'Privada' })
  @Transform(trim)
  @IsString({ message: REQUIRED_MESSAGE })
  @MinLength(1, { message: REQUIRED_MESSAGE })
  @MaxLength(200, { message: 'La dirección admite máximo 200 caracteres.' })
  operationalAddress: string

  @ApiProperty({ example: 4.5339, description: 'Marcada en el mapa (máx. 6 decimales)' })
  @IsNumber(
    { maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false },
    { message: 'La latitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-90, { message: 'La latitud debe estar entre -90 y 90.' })
  @Max(90, { message: 'La latitud debe estar entre -90 y 90.' })
  latitude: number

  @ApiProperty({ example: -75.6811 })
  @IsNumber(
    { maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false },
    { message: 'La longitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-180, { message: 'La longitud debe estar entre -180 y 180.' })
  @Max(180, { message: 'La longitud debe estar entre -180 y 180.' })
  longitude: number

  @ApiPropertyOptional({ example: 'Comida casera del Quindío.', maxLength: 500 })
  @ValidateIf((dto: CreateRestaurantDto) => dto.description !== undefined)
  @Transform(trim)
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(500, { message: 'La descripción admite máximo 500 caracteres.' })
  description?: string
}

/** Comisión (solo pedidos futuros) y suspensión del restaurante. */
export class UpdateAdminRestaurantDto {
  @ApiPropertyOptional({ example: 12, minimum: 0, maximum: 100 })
  @ValidateIf((dto: UpdateAdminRestaurantDto) => dto.serviceCommissionPct !== undefined)
  @IsNumber(
    { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false },
    { message: COMMISSION_MESSAGE },
  )
  @Min(0, { message: COMMISSION_MESSAGE })
  @Max(100, { message: COMMISSION_MESSAGE })
  serviceCommissionPct?: number

  @ApiPropertyOptional({ description: 'false = suspender ("Restaurante cerrado")' })
  @IsOptional()
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean
}
