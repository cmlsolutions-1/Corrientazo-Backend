import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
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

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value

export class AddressDto {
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

  @ApiPropertyOptional({ description: 'true = convertirla en la principal' })
  @ValidateIf((dto: UpdateAddressDto) => dto.isDefault !== undefined)
  @IsBoolean({ message: 'isDefault debe ser verdadero o falso.' })
  isDefault?: boolean
}

export class CreateAddressDto extends UpdateAddressDto {}
