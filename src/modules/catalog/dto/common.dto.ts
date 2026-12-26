import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsInt, isURL, Max, MaxLength, Min, ValidateBy } from 'class-validator'
import { IMAGE_KEY_PATTERN, isStorageKey } from '../../restaurants/images/image-keys.js'
import { CityDto } from '../../territory/dto/city.dto.js'
import type { Restaurant } from '../../restaurants/entities/restaurant.entity.js'

/** Máximo de `numeric(12,0)`: 999.999.999.999 COP (cabe sin pérdida en un `number`). */
export const MAX_COP = 999_999_999_999

export const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value

/** Monto en COP: entero positivo en el JSON de entrada; se devuelve como texto. */
export function MoneyField(label: string): PropertyDecorator {
  return (target, key) => {
    IsInt({ message: `${label} debe ser un número entero de pesos.` })(target, key)
    Min(1, { message: `${label} debe ser mayor que 0.` })(target, key)
    Max(MAX_COP, { message: `${label} es demasiado grande.` })(target, key)
  }
}

/**
 * Imagen: una URL http(s) externa (como hasta ahora) o la `key` devuelta por
 * `POST /v1/restaurant/me/images/uploads`. Que la clave sea del restaurante y esté subida lo
 * verifica el servicio (`RestaurantImagesService.assertUsable`).
 */
export function ImageUrlField(): PropertyDecorator {
  return (target, key) => {
    Transform(trim)(target, key)
    ValidateBy(
      {
        name: 'isImageRef',
        validator: {
          validate: (value: unknown) =>
            typeof value === 'string' &&
            (isStorageKey(value)
              ? IMAGE_KEY_PATTERN.test(value)
              : isURL(value, { protocols: ['https', 'http'], require_protocol: true })),
        },
      },
      { message: 'La imagen debe ser una URL http(s) válida o una imagen subida.' },
    )(target, key)
    MaxLength(500, { message: 'La URL de la imagen admite máximo 500 caracteres.' })(target, key)
  }
}

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export class RestaurantRefDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() slug: string
  @ApiProperty() name: string
  @ApiProperty() publicSector: string
  @ApiProperty({ description: 'false = "Restaurante cerrado"' }) active: boolean
  @ApiProperty({ type: CityDto }) city: CityDto

  static from(
    restaurant: Restaurant & { city: NonNullable<Restaurant['city']> },
  ): RestaurantRefDto {
    return {
      id: restaurant.id,
      slug: restaurant.slug,
      name: restaurant.name,
      publicSector: restaurant.publicSector,
      active: restaurant.active,
      city: CityDto.from(restaurant.city),
    }
  }
}
