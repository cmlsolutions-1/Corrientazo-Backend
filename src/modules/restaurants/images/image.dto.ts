import { ApiProperty } from '@nestjs/swagger'
import { IsIn, IsInt, Max, Min } from 'class-validator'
import {
  IMAGE_CONTENT_TYPES,
  IMAGE_TARGETS,
  type ImageContentType,
  type ImageTarget,
  MAX_IMAGE_BYTES,
} from './image-keys.js'

export class ImageUploadRequestDto {
  @ApiProperty({ enum: IMAGE_TARGETS, description: 'Para qué es la imagen' })
  @IsIn(IMAGE_TARGETS, { message: `target debe ser uno de: ${IMAGE_TARGETS.join(', ')}.` })
  target: ImageTarget

  @ApiProperty({ enum: IMAGE_CONTENT_TYPES })
  @IsIn(IMAGE_CONTENT_TYPES, { message: 'La imagen debe ser JPG, PNG o WebP.' })
  contentType: ImageContentType

  @ApiProperty({ minimum: 1, maximum: MAX_IMAGE_BYTES, description: 'Tamaño exacto en bytes' })
  @IsInt({ message: 'sizeBytes debe ser un número entero.' })
  @Min(1, { message: 'La imagen está vacía.' })
  @Max(MAX_IMAGE_BYTES, { message: 'La imagen debe pesar máximo 8 MB.' })
  sizeBytes: number
}

export class ImageUploadDto {
  @ApiProperty({
    example: 'restaurants/<restaurante>/product/<uuid>.jpg',
    description: 'Va en `imageUrl` del perfil, del producto o de la promoción',
  })
  key: string
  @ApiProperty({ description: 'URL firmada de vida corta (S3_UPLOAD_URL_TTL)' }) uploadUrl: string
  @ApiProperty({ enum: ['PUT'] }) method: 'PUT'
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Encabezados que la subida debe enviar tal cual (forman parte de la firma)',
  })
  headers: Record<string, string>
  @ApiProperty({ format: 'date-time' }) expiresAt: string
}
