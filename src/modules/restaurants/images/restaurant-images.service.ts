import { HttpStatus, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DomainException } from '../../../common/errors/domain.exception.js'
import { detectImageType, IMAGE_SIGNATURE_BYTES } from '../../../common/storage/image-signature.js'
import {
  ObjectStorage,
  StorageUnavailableError,
  type StoredObject,
} from '../../../common/storage/object-storage.js'
import type { Env } from '../../../config/env.schema.js'
import type { ImageUploadDto, ImageUploadRequestDto } from './image.dto.js'
import { type ImageProblem, imageKeyProblem, isStorageKey, newImageKey } from './image-keys.js'

const PROBLEM_MESSAGES: Record<ImageProblem, string> = {
  NOT_OWNED: 'La imagen no es de este restaurante. Súbela de nuevo.',
  NOT_UPLOADED: 'La imagen no se terminó de subir. Súbela de nuevo.',
  INVALID_TYPE: 'La imagen debe ser JPG, PNG o WebP.',
  INVALID_CONTENT: 'El archivo no es una imagen JPG, PNG o WebP válida. Súbela de nuevo.',
  TOO_LARGE: 'La imagen debe pesar máximo 8 MB.',
}

/**
 * Imágenes del catálogo (restaurante, productos y promociones). `image_url` guarda una URL
 * externa (como hasta ahora) o una clave del bucket subida con `uploadUrl`; al leer, la clave se
 * convierte en una URL firmada de S3_IMAGE_URL_TTL y la URL externa sale tal cual.
 */
@Injectable()
export class RestaurantImagesService {
  private readonly logger = new Logger(RestaurantImagesService.name)
  private readonly readTtlSeconds: number

  constructor(
    private readonly storage: ObjectStorage,
    config: ConfigService<Env, true>,
  ) {
    this.readTtlSeconds = Math.floor(config.get('S3_IMAGE_URL_TTL', { infer: true }) / 1000)
  }

  async uploadUrl(restaurantId: string, dto: ImageUploadRequestDto): Promise<ImageUploadDto> {
    const key = newImageKey(restaurantId, dto.target, dto.contentType)
    try {
      const upload = await this.storage.presignUpload(key, dto.contentType, dto.sizeBytes)
      return {
        key,
        uploadUrl: upload.url,
        method: upload.method,
        headers: upload.headers,
        expiresAt: upload.expiresAt.toISOString(),
      }
    } catch (error) {
      throw storageError(error)
    }
  }

  /**
   * Antes de guardar `imageUrl`: una URL externa pasa; una clave debe ser del restaurante y estar
   * subida con un tipo, un tamaño y un contenido real permitidos (422 INVALID_IMAGE si no).
   */
  async assertUsable(restaurantId: string, value: string | null | undefined): Promise<void> {
    if (!value || !isStorageKey(value)) return
    let problem = imageKeyProblem(value, restaurantId, undefined)
    if (!problem) {
      let stored: StoredObject | null
      try {
        stored = await this.storage.stat(value)
        problem = imageKeyProblem(value, restaurantId, stored)
        if (!problem) {
          const head = await this.storage.readPrefix(value, IMAGE_SIGNATURE_BYTES)
          problem = imageKeyProblem(value, restaurantId, stored, head && detectImageType(head))
        }
      } catch (error) {
        throw storageError(error)
      }
    }
    if (problem) {
      throw new DomainException(
        'INVALID_IMAGE',
        PROBLEM_MESSAGES[problem],
        HttpStatus.UNPROCESSABLE_ENTITY,
        { reason: problem },
      )
    }
  }

  /** URL para mostrar: firmada si es una clave del bucket, tal cual si es externa. */
  async resolve(value: string | null): Promise<string | null> {
    if (!value || !isStorageKey(value)) return value
    try {
      return await this.storage.presignDownload(value, this.readTtlSeconds)
    } catch (error) {
      // Firmar no sale a la red; si aun así falla, el catálogo se muestra sin esa imagen.
      this.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'No se pudo firmar una imagen',
      )
      return null
    }
  }

  /** Reemplaza `imageUrl` en cada elemento (en el sitio) y devuelve la misma lista. */
  async resolveAll<T extends { imageUrl: string | null }>(items: T[]): Promise<T[]> {
    await Promise.all(
      items.map(async (item) => {
        item.imageUrl = await this.resolve(item.imageUrl)
      }),
    )
    return items
  }

  async resolveOne<T extends { imageUrl: string | null }>(item: T): Promise<T> {
    item.imageUrl = await this.resolve(item.imageUrl)
    return item
  }
}

function storageError(error: unknown): unknown {
  if (!(error instanceof StorageUnavailableError)) return error
  return new DomainException(
    'STORAGE_UNAVAILABLE',
    'No pudimos procesar la imagen en este momento. Inténtalo de nuevo en unos minutos.',
    HttpStatus.SERVICE_UNAVAILABLE,
  )
}
