import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { trim } from '../../catalog/dto/common.dto.js'
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  PHOTO_CONTENT_TYPES,
  type PhotoContentType,
} from '../entities/review-photo.entity.js'

/** Un texto opcional vacío se guarda como NULL. */
const emptyToNull = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function RatingField(label: string): PropertyDecorator {
  return (target, key) => {
    IsInt({ message: `${label} debe ser un número entero de 1 a 5.` })(target, key)
    Min(1, { message: `${label} debe ser de 1 a 5.` })(target, key)
    Max(5, { message: `${label} debe ser de 1 a 5.` })(target, key)
  }
}

// ---- Entrada ----

export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @RatingField('La calificación de la comida')
  foodRating: number

  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @RatingField('La calificación de la entrega')
  deliveryRating: number

  @ApiProperty({ maxLength: 2000 })
  @Transform(trim)
  @IsString({ message: 'Escribe un comentario.' })
  @IsNotEmpty({ message: 'Escribe un comentario.' })
  @MaxLength(2000, { message: 'El comentario admite máximo 2000 caracteres.' })
  comment: string

  @ApiPropertyOptional({
    type: String,
    maxLength: 300,
    nullable: true,
    description: '"Recomienda: …"',
  })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString({ message: 'Las recomendaciones deben ser texto.' })
  @MaxLength(300, { message: 'Las recomendaciones admiten máximo 300 caracteres.' })
  recommendations?: string | null

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    maxItems: MAX_PHOTOS,
    description: 'Claves de `POST /reviews/photo-uploads`, ya subidas. En este orden se muestran.',
  })
  @IsOptional()
  @IsArray({ message: 'photoKeys debe ser una lista.' })
  @ArrayMaxSize(MAX_PHOTOS, { message: 'Puedes adjuntar máximo tres fotos.' })
  @ArrayUnique({ message: 'No repitas fotos.' })
  @IsString({ each: true, message: 'Cada foto debe ser una clave de subida.' })
  @MaxLength(300, { each: true, message: 'Clave de foto inválida.' })
  photoKeys?: string[]
}

export class PhotoUploadRequestDto {
  @ApiProperty({ enum: PHOTO_CONTENT_TYPES })
  @IsIn(PHOTO_CONTENT_TYPES, { message: 'Solo puedes adjuntar imágenes JPG, PNG o WebP.' })
  contentType: PhotoContentType

  @ApiProperty({ minimum: 1, maximum: MAX_PHOTO_BYTES, description: 'Tamaño exacto en bytes' })
  @IsInt({ message: 'sizeBytes debe ser un número entero.' })
  @Min(1, { message: 'La foto está vacía.' })
  @Max(MAX_PHOTO_BYTES, { message: 'Cada foto debe pesar máximo 8 MB.' })
  sizeBytes: number
}

export class RespondReviewDto {
  @ApiProperty({ maxLength: 2000 })
  @Transform(trim)
  @IsString({ message: 'Escribe la respuesta.' })
  @IsNotEmpty({ message: 'Escribe la respuesta.' })
  @MaxLength(2000, { message: 'La respuesta admite máximo 2000 caracteres.' })
  response: string
}

export const MODERATION_FILTERS = ['REPORTED', 'HIDDEN', 'ALL'] as const
export type ModerationFilter = (typeof MODERATION_FILTERS)[number]

export class AdminReviewsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: MODERATION_FILTERS,
    default: 'REPORTED',
    description: 'REPORTED = cola de moderación (reportadas sin revisar, la más antigua primero)',
  })
  @IsOptional()
  @IsIn(MODERATION_FILTERS, { message: 'status debe ser REPORTED, HIDDEN o ALL.' })
  status: ModerationFilter = 'REPORTED'
}

// ---- Salida ----

export class PhotoUploadDto {
  @ApiProperty({ example: 'reviews/<usuario>/<uuid>.jpg', description: 'Va en `photoKeys`' })
  key: string
  @ApiProperty({ description: 'URL firmada de vida corta' }) uploadUrl: string
  @ApiProperty({ enum: ['PUT'] }) method: 'PUT'
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Encabezados que la subida debe enviar tal cual (forman parte de la firma)',
  })
  headers: Record<string, string>
  @ApiProperty({ format: 'date-time' }) expiresAt: string
}

export class ReviewPhotoDto {
  @ApiProperty({ description: 'URL firmada de lectura, de vida corta' }) url: string
  @ApiProperty({ enum: PHOTO_CONTENT_TYPES }) contentType: PhotoContentType
}

export class ReviewResponseDto {
  @ApiProperty() text: string
  @ApiProperty({ format: 'date-time' }) respondedAt: string
}

/** Reseña pública ("Compra verificada"): sin datos del cliente salvo su nombre abreviado. */
export class PublicReviewDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ minimum: 1, maximum: 5 }) foodRating: number
  @ApiProperty({ minimum: 1, maximum: 5 }) deliveryRating: number
  @ApiProperty() comment: string
  @ApiProperty({ type: String, nullable: true }) recommendations: string | null
  @ApiProperty({ type: ReviewPhotoDto, isArray: true }) photos: ReviewPhotoDto[]
  @ApiProperty({ example: 'Camila R.', description: 'Nombre e inicial del apellido (D-24)' })
  reviewerName: string
  @ApiProperty({ format: 'date-time' }) createdAt: string
  @ApiProperty({
    type: ReviewResponseDto,
    nullable: true,
    description: 'Respuesta del restaurante',
  })
  response: ReviewResponseDto | null
}

/** La reseña propia del cliente. */
export class OwnReviewDto extends PublicReviewDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty({ description: 'Ocultada por moderación (no se muestra en público)' })
  hidden: boolean
}

/** Panel de reseñas del restaurante (incluye las ocultas y el estado del reporte). */
export class RestaurantReviewDto extends PublicReviewDto {
  @ApiProperty({ format: 'uuid' }) orderId: string
  @ApiProperty({ example: 'COR-1050' }) orderNumber: string
  @ApiProperty() customerName: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) reportedAt: string | null
  @ApiProperty() hidden: boolean
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) moderatedAt: string | null
}

export class ReviewRestaurantRefDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() name: string
}

export class AdminReviewDto extends RestaurantReviewDto {
  @ApiProperty({ type: ReviewRestaurantRefDto }) restaurant: ReviewRestaurantRefDto
}

export class PublicReviewPageDto {
  @ApiProperty({ type: PublicReviewDto, isArray: true }) items: PublicReviewDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class RestaurantReviewPageDto {
  @ApiProperty({ type: RestaurantReviewDto, isArray: true }) items: RestaurantReviewDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}

export class AdminReviewPageDto {
  @ApiProperty({ type: AdminReviewDto, isArray: true }) items: AdminReviewDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
}
