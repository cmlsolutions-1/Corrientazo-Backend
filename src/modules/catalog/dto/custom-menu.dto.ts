import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator'
import {
  MEAL_SERVICES,
  type MealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { MoneyField, trim } from './common.dto.js'

const MEAL_SERVICE_MESSAGE = `El servicio debe ser uno de: ${MEAL_SERVICES.join(', ')}.`

export class MenuOptionGroupDto {
  @ApiProperty() id: number
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ example: 'Proteína' }) name: string
  @ApiProperty() sortOrder: number
}

export class MealServiceQueryDto {
  @ApiPropertyOptional({ enum: MEAL_SERVICES })
  @IsOptional()
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService?: MealService
}

export class CustomMenuOptionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ type: MenuOptionGroupDto }) optionGroup: MenuOptionGroupDto
  @ApiProperty() name: string
  @ApiProperty() description: string
  @ApiProperty({ example: '6500', description: 'COP' }) price: string
  @ApiProperty() active: boolean
}

/** Opción pública del menú al gusto: sin estado ni datos internos (solo se listan las activas). */
export class PublicCustomMenuOptionDto {
  @ApiProperty({ format: 'uuid', description: 'Va en optionIds de POST /v1/cart/items' })
  id: string
  @ApiProperty({ example: 'Huevos rancheros' }) name: string
  @ApiProperty() description: string
  @ApiProperty({ example: '6500', description: 'COP' }) price: string
}

export class PublicCustomMenuGroupDto {
  @ApiProperty({ type: MenuOptionGroupDto }) group: MenuOptionGroupDto
  @ApiProperty({ type: PublicCustomMenuOptionDto, isArray: true })
  options: PublicCustomMenuOptionDto[]
}

export class UpdateCustomMenuOptionDto {
  @ApiPropertyOptional({ description: 'Grupo de GET /v1/menu-option-groups (define el servicio)' })
  @ValidateIf((dto: UpdateCustomMenuOptionDto) => dto.optionGroupId !== undefined)
  @Type(() => Number)
  @IsInt({ message: 'Elige un grupo del menú.' })
  @Min(1, { message: 'Elige un grupo del menú.' })
  optionGroupId?: number

  @ApiPropertyOptional({ example: 'Huevos rancheros' })
  @ValidateIf((dto: UpdateCustomMenuOptionDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el nombre de la opción.' })
  @IsNotEmpty({ message: 'Ingresa el nombre de la opción.' })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name?: string

  @ApiPropertyOptional()
  @ValidateIf((dto: UpdateCustomMenuOptionDto) => dto.description !== undefined)
  @Transform(trim)
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(500, { message: 'La descripción admite máximo 500 caracteres.' })
  description?: string

  @ApiPropertyOptional({ type: Number, example: 6500 })
  @ValidateIf((dto: UpdateCustomMenuOptionDto) => dto.price !== undefined)
  @MoneyField('El precio')
  price?: number

  @ApiPropertyOptional({ description: 'false = desactivar' })
  @ValidateIf((dto: UpdateCustomMenuOptionDto) => dto.active !== undefined)
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean
}

/** `optionGroupId`, `name` y `price` son obligatorios (se exigen en el servicio). */
export class CreateCustomMenuOptionDto extends UpdateCustomMenuOptionDto {}
