import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator'
import { RatingSummaryDto } from '../../restaurants/dto/rating.dto.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  MEAL_SERVICES,
  type MealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { PRODUCT_TYPES, type ProductType } from '../entities/product.entity.js'
import { ImageUrlField, MoneyField, RestaurantRefDto, trim } from './common.dto.js'

const trimEach = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? (value as unknown[]).map((item) => (typeof item === 'string' ? item.trim() : item))
    : value

const MEAL_SERVICE_MESSAGE = `El servicio debe ser uno de: ${MEAL_SERVICES.join(', ')}.`
const PRODUCT_TYPE_MESSAGE = `El tipo debe ser uno de: ${PRODUCT_TYPES.join(', ')}.`
const SMALLINT_MAX = 32767
const INT_MAX = 2_147_483_647

// ---- Salida ----

export class ProductPromotionDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty({ example: '15000', description: 'COP' }) promoPrice: string
  @ApiProperty({ format: 'date' }) startsOn: string
  @ApiProperty({ format: 'date' }) endsOn: string
}

/** Tarjeta del catálogo público: sin estado interno (visible/agotado) ni fechas de auditoría. */
export class ProductSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty() description: string
  @ApiProperty({ type: String, nullable: true }) imageUrl: string | null
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ enum: PRODUCT_TYPES }) productType: ProductType
  @ApiProperty({ example: '18000', description: 'Precio base (COP)' }) price: string
  @ApiProperty({ example: '15000', description: 'Precio a pagar hoy (con la promoción vigente)' })
  currentPrice: string
  @ApiProperty({ type: ProductPromotionDto, nullable: true, description: 'Solo si está vigente' })
  promotion: ProductPromotionDto | null
  @ApiProperty({ description: 'Unidades disponibles' }) stock: number
  @ApiProperty() prepMinutes: number
  @ApiProperty() allowsScheduling: boolean
  @ApiProperty({ type: RestaurantRefDto }) restaurant: RestaurantRefDto
}

/** Detalle público. Las reseñas, paginadas, en `GET /products/:id/reviews`. */
export class ProductDetailDto extends ProductSummaryDto {
  @ApiProperty({ description: 'true = "Agotado"' }) soldOut: boolean
  @ApiProperty({
    type: RatingSummaryDto,
    description:
      'De las reseñas visibles de pedidos con este producto. Sin reseñas, el frontend muestra la ' +
      'del restaurante',
  })
  rating: RatingSummaryDto
  @ApiProperty({ type: String, isArray: true, description: 'Qué incluye, en orden' })
  ingredients: string[]
  @ApiProperty({ type: String, isArray: true }) allergens: string[]
}

export class OwnProductPromotionDto extends ProductPromotionDto {
  @ApiProperty({ description: 'false = pausada' }) active: boolean
  @ApiProperty({ description: 'Activa y dentro de la vigencia hoy (Bogotá)' }) current: boolean
}

/** Producto visto por su restaurante: todo, incluidos los estados. */
export class OwnProductDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
  @ApiProperty() description: string
  @ApiProperty({ type: String, nullable: true }) imageUrl: string | null
  @ApiProperty({ enum: MEAL_SERVICES }) mealService: MealService
  @ApiProperty({ enum: PRODUCT_TYPES }) productType: ProductType
  @ApiProperty({ example: '18000' }) price: string
  @ApiProperty() stock: number
  @ApiProperty() prepMinutes: number
  @ApiProperty({ description: 'false = oculto' }) active: boolean
  @ApiProperty({ description: 'true = agotado' }) soldOut: boolean
  @ApiProperty() allowsScheduling: boolean
  @ApiProperty({ type: String, isArray: true }) ingredients: string[]
  @ApiProperty({ type: String, isArray: true }) allergens: string[]
  @ApiProperty({ type: OwnProductPromotionDto, nullable: true })
  promotion: OwnProductPromotionDto | null
  @ApiProperty({ format: 'date-time' }) createdAt: string
  @ApiProperty({ format: 'date-time' }) updatedAt: string
}

export class ProductPageDto {
  @ApiProperty({ type: ProductSummaryDto, isArray: true }) items: ProductSummaryDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class OwnProductPageDto {
  @ApiProperty({ type: OwnProductDto, isArray: true }) items: OwnProductDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

// ---- Entrada ----

export class ListProductsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'cityId debe ser un identificador válido.' })
  cityId?: string

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Solo los productos de este restaurante (combinable con los demás filtros)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'restaurantId debe ser un identificador válido.' })
  restaurantId?: string

  @ApiPropertyOptional({ enum: MEAL_SERVICES })
  @IsOptional()
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService?: MealService

  @ApiPropertyOptional({ enum: PRODUCT_TYPES })
  @IsOptional()
  @IsIn(PRODUCT_TYPES, { message: PRODUCT_TYPE_MESSAGE })
  type?: ProductType

  @ApiPropertyOptional({
    description: 'Busca en nombre, descripción, ingredientes y restaurante (sin tildes)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'q debe ser texto.' })
  @MaxLength(100, { message: 'La búsqueda admite máximo 100 caracteres.' })
  q?: string
}

/**
 * Campos editables de un producto (editor del frontend + ADR-11: servicio y tipo por separado).
 * En la creación, `name`, `mealService`, `productType`, `price` y `stock` son obligatorios.
 */
export class UpdateProductDto {
  @ApiPropertyOptional({ example: 'Bandeja casera' })
  @ValidateIf((dto: UpdateProductDto) => dto.name !== undefined)
  @Transform(trim)
  @IsString({ message: 'Ingresa el nombre del producto.' })
  @IsNotEmpty({ message: 'Ingresa el nombre del producto.' })
  @MaxLength(120, { message: 'El nombre admite máximo 120 caracteres.' })
  name?: string

  @ApiPropertyOptional()
  @ValidateIf((dto: UpdateProductDto) => dto.description !== undefined)
  @Transform(trim)
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(1000, { message: 'La descripción admite máximo 1000 caracteres.' })
  description?: string

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ImageUrlField()
  imageUrl?: string | null

  @ApiPropertyOptional({ enum: MEAL_SERVICES, description: 'Servicio que rige su horario' })
  @ValidateIf((dto: UpdateProductDto) => dto.mealService !== undefined)
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService?: MealService

  @ApiPropertyOptional({ enum: PRODUCT_TYPES })
  @ValidateIf((dto: UpdateProductDto) => dto.productType !== undefined)
  @IsIn(PRODUCT_TYPES, { message: PRODUCT_TYPE_MESSAGE })
  productType?: ProductType

  @ApiPropertyOptional({ type: Number, example: 18000, description: 'COP, entero' })
  @ValidateIf((dto: UpdateProductDto) => dto.price !== undefined)
  @MoneyField('El precio')
  price?: number

  @ApiPropertyOptional({ minimum: 0, example: 12, description: 'Inventario (valor absoluto)' })
  @ValidateIf((dto: UpdateProductDto) => dto.stock !== undefined)
  @IsInt({ message: 'El inventario debe ser un número entero.' })
  @Min(0, { message: 'El inventario no puede ser negativo.' })
  @Max(INT_MAX, { message: 'El inventario es demasiado grande.' })
  stock?: number

  @ApiPropertyOptional({ minimum: 1, example: 30 })
  @ValidateIf((dto: UpdateProductDto) => dto.prepMinutes !== undefined)
  @IsInt({ message: 'La preparación debe ser un número entero de minutos.' })
  @Min(1, { message: 'La preparación debe ser de al menos 1 minuto.' })
  @Max(SMALLINT_MAX, { message: 'La preparación es demasiado larga.' })
  prepMinutes?: number

  @ApiPropertyOptional({ description: 'false = ocultar' })
  @ValidateIf((dto: UpdateProductDto) => dto.active !== undefined)
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active?: boolean

  @ApiPropertyOptional({ description: 'true = agotar' })
  @ValidateIf((dto: UpdateProductDto) => dto.soldOut !== undefined)
  @IsBoolean({ message: 'soldOut debe ser verdadero o falso.' })
  soldOut?: boolean

  @ApiPropertyOptional()
  @ValidateIf((dto: UpdateProductDto) => dto.allowsScheduling !== undefined)
  @IsBoolean({ message: 'allowsScheduling debe ser verdadero o falso.' })
  allowsScheduling?: boolean

  @ApiPropertyOptional({ type: String, isArray: true, description: 'Qué incluye, en orden' })
  @ValidateIf((dto: UpdateProductDto) => dto.ingredients !== undefined)
  @IsArray({ message: 'ingredients debe ser una lista.' })
  @ArrayMaxSize(50, { message: 'Máximo 50 ingredientes.' })
  @Transform(trimEach)
  @IsString({ each: true, message: 'Cada ingrediente debe ser texto.' })
  @IsNotEmpty({ each: true, message: 'Los ingredientes no pueden estar vacíos.' })
  @MaxLength(80, { each: true, message: 'Cada ingrediente admite máximo 80 caracteres.' })
  ingredients?: string[]

  @ApiPropertyOptional({ type: String, isArray: true, example: ['Huevo'] })
  @ValidateIf((dto: UpdateProductDto) => dto.allergens !== undefined)
  @IsArray({ message: 'allergens debe ser una lista.' })
  @ArrayMaxSize(20, { message: 'Máximo 20 alérgenos.' })
  @Transform(trimEach)
  @IsString({ each: true, message: 'Cada alérgeno debe ser texto.' })
  @IsNotEmpty({ each: true, message: 'Los alérgenos no pueden estar vacíos.' })
  @MaxLength(60, { each: true, message: 'Cada alérgeno admite máximo 60 caracteres.' })
  allergens?: string[]
}

/** Igual que la edición; `REQUIRED_ON_CREATE` se exige en el servicio con un mensaje por campo. */
export class CreateProductDto extends UpdateProductDto {}

/** Campos obligatorios al crear (se validan aparte para dar un mensaje por campo). */
export const REQUIRED_ON_CREATE = ['name', 'mealService', 'productType', 'price', 'stock'] as const

export class OwnProductsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: MEAL_SERVICES })
  @IsOptional()
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService?: MealService
}
