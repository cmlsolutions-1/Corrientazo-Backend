import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator'
import { CityDto } from '../../territory/dto/city.dto.js'
import type { CustomerAddress } from '../entities/customer-address.entity.js'
import { HOUSING_TYPES, type HousingType, housingOf } from '../housing.js'
import { HousingDetailsDto } from './housing.dto.js'

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value

/** Texto recortado; vacío = null (borra el dato opcional). */
const emptyToNull = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export class AddressDto extends HousingDetailsDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Casa' }) label: string
  @ApiProperty({ type: CityDto }) city: CityDto
  @ApiProperty({ example: 'La Castellana' }) sector: string
  @ApiProperty({ example: 'Cra. 13 #9-22' }) addressLine: string
  @ApiProperty({ example: 'Portería azul' }) reference: string
  @ApiProperty({ type: String, nullable: true, example: '4.536900' }) latitude: string | null
  @ApiProperty({ type: String, nullable: true, example: '-75.680300' }) longitude: string | null
  @ApiProperty({ description: 'Dirección principal (máximo una)' }) isDefault: boolean

  static from(address: CustomerAddress & { city: NonNullable<CustomerAddress['city']> }) {
    const dto: AddressDto = {
      id: address.id,
      label: address.label,
      city: CityDto.from(address.city),
      sector: address.sector,
      addressLine: address.addressLine,
      reference: address.reference,
      latitude: address.latitude,
      longitude: address.longitude,
      ...housingOf(address),
      isDefault: address.isDefault,
    }
    return dto
  }
}

/**
 * Campos editables (perfil del frontend: nombre, ciudad, sector, dirección e indicaciones) más la
 * ubicación marcada en el mapa (D-3) y la marca de principal. En la creación `label`, `cityId`,
 * `sector` y `addressLine` son obligatorios (se exigen en el servicio).
 */
export class UpdateAddressDto {
  @ApiPropertyOptional({ example: 'Casa' })
  @ValidateIf((dto: UpdateAddressDto) => dto.label !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el nombre de la dirección.' })
  @IsNotEmpty({ message: 'Ingresa el nombre de la dirección.' })
  @MaxLength(60, { message: 'El nombre admite máximo 60 caracteres.' })
  label?: string

  @ApiPropertyOptional({ format: 'uuid', description: 'Ciudad de GET /v1/cities' })
  @ValidateIf((dto: UpdateAddressDto) => dto.cityId !== undefined)
  @IsUUID('all', { message: 'Elige una ciudad válida.' })
  cityId?: string

  @ApiPropertyOptional({ example: 'La Castellana' })
  @ValidateIf((dto: UpdateAddressDto) => dto.sector !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el sector o barrio.' })
  @IsNotEmpty({ message: 'Ingresa el sector o barrio.' })
  @MaxLength(120, { message: 'El sector admite máximo 120 caracteres.' })
  sector?: string

  @ApiPropertyOptional({ example: 'Cra. 13 #9-22' })
  @ValidateIf((dto: UpdateAddressDto) => dto.addressLine !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa la dirección.' })
  @IsNotEmpty({ message: 'Ingresa la dirección.' })
  @MaxLength(200, { message: 'La dirección admite máximo 200 caracteres.' })
  addressLine?: string

  @ApiPropertyOptional({ example: 'Portería azul' })
  @ValidateIf((dto: UpdateAddressDto) => dto.reference !== undefined)
  @Transform(trim)
  @IsString({ message: 'Las indicaciones deben ser texto.' })
  @MaxLength(300, { message: 'Las indicaciones admiten máximo 300 caracteres.' })
  reference?: string

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 4.5369,
    description: 'Con longitude; ambas o ninguna. Sin ubicación no se calcula el domicilio.',
  })
  @ValidateIf((dto: UpdateAddressDto) => dto.latitude !== undefined && dto.latitude !== null)
  @IsNumber(
    { maxDecimalPlaces: 6 },
    { message: 'La latitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-90, { message: 'La latitud debe estar entre -90 y 90.' })
  @Max(90, { message: 'La latitud debe estar entre -90 y 90.' })
  latitude?: number | null

  @ApiPropertyOptional({ type: Number, nullable: true, example: -75.6803 })
  @ValidateIf((dto: UpdateAddressDto) => dto.longitude !== undefined && dto.longitude !== null)
  @IsNumber(
    { maxDecimalPlaces: 6 },
    { message: 'La longitud debe ser un número (máx. 6 decimales).' },
  )
  @Min(-180, { message: 'La longitud debe estar entre -180 y 180.' })
  @Max(180, { message: 'La longitud debe estar entre -180 y 180.' })
  longitude?: number | null

  @ApiPropertyOptional({ enum: HOUSING_TYPES, nullable: true, description: 'Tipo de vivienda' })
  @Transform(emptyToNull)
  @ValidateIf((dto: UpdateAddressDto) => dto.housingType !== undefined && dto.housingType !== null)
  @IsIn(HOUSING_TYPES, { message: 'Elige un tipo de vivienda válido.' })
  housingType?: HousingType | null

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 120,
    example: 'Conjunto Los Robles',
  })
  @Transform(emptyToNull)
  @ValidateIf((dto: UpdateAddressDto) => dto.complexName !== undefined && dto.complexName !== null)
  @IsString({ message: 'El nombre del conjunto debe ser texto.' })
  @MaxLength(120, { message: 'El nombre del conjunto admite máximo 120 caracteres.' })
  complexName?: string | null

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 30, example: '3' })
  @Transform(emptyToNull)
  @ValidateIf((dto: UpdateAddressDto) => dto.tower !== undefined && dto.tower !== null)
  @IsString({ message: 'La torre debe ser texto.' })
  @MaxLength(30, { message: 'La torre admite máximo 30 caracteres.' })
  tower?: string | null

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 30, example: '502' })
  @Transform(emptyToNull)
  @ValidateIf((dto: UpdateAddressDto) => dto.apartment !== undefined && dto.apartment !== null)
  @IsString({ message: 'El apartamento debe ser texto.' })
  @MaxLength(30, { message: 'El apartamento admite máximo 30 caracteres.' })
  apartment?: string | null

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 300 })
  @Transform(emptyToNull)
  @ValidateIf(
    (dto: UpdateAddressDto) => dto.gateInstructions !== undefined && dto.gateInstructions !== null,
  )
  @IsString({ message: 'Las indicaciones para portería deben ser texto.' })
  @MaxLength(300, { message: 'Las indicaciones para portería admiten máximo 300 caracteres.' })
  gateInstructions?: string | null

  @ApiPropertyOptional({ description: 'true = convertirla en la principal' })
  @ValidateIf((dto: UpdateAddressDto) => dto.isDefault !== undefined)
  @IsBoolean({ message: 'isDefault debe ser verdadero o falso.' })
  isDefault?: boolean
}

export class CreateAddressDto extends UpdateAddressDto {}
