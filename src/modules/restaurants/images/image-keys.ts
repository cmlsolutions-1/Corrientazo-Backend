import { randomUUID } from 'node:crypto'
import type { ImageSignature } from '../../../common/storage/image-signature.js'
import type { StoredObject } from '../../../common/storage/object-storage.js'

/** Qué imagen se sube: la del restaurante, la de un producto o la de una promoción. */
export const IMAGE_TARGETS = ['RESTAURANT', 'PRODUCT', 'PROMOTION'] as const
export type ImageTarget = (typeof IMAGE_TARGETS)[number]

export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number]
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

const EXTENSION: Record<ImageContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** `restaurants/<restaurante>/<restaurant|product|promotion>/<uuid>.<jpg|png|webp>` */
export const IMAGE_KEY_PATTERN = new RegExp(
  `^restaurants/(${UUID})/(restaurant|product|promotion)/${UUID}\\.(jpg|png|webp)$`,
)

/** Un valor de `image_url` es una clave del bucket si no es una URL http(s). */
export const isStorageKey = (value: string): boolean => !/^https?:\/\//i.test(value)

export function newImageKey(
  restaurantId: string,
  target: ImageTarget,
  contentType: ImageContentType,
  id = randomUUID(),
): string {
  return `restaurants/${restaurantId}/${target.toLowerCase()}/${id}.${EXTENSION[contentType]}`
}

export type ImageProblem =
  'NOT_OWNED' | 'NOT_UPLOADED' | 'INVALID_TYPE' | 'INVALID_CONTENT' | 'TOO_LARGE'

/**
 * Problema de una clave subida, o `null` si se puede usar: debe ser del prefijo del restaurante y
 * el objeto guardado debe tener el tipo de su extensión, un tamaño permitido y un contenido real
 * de ese tipo (`detected`, la firma de sus primeros bytes; undefined = aún no se leyó).
 */
export function imageKeyProblem(
  key: string,
  restaurantId: string,
  stored: StoredObject | null | undefined,
  detected?: ImageSignature | null,
): ImageProblem | null {
  const match = IMAGE_KEY_PATTERN.exec(key)
  if (!match || match[1] !== restaurantId.toLowerCase()) return 'NOT_OWNED'
  if (stored === undefined) return null
  if (!stored) return 'NOT_UPLOADED'
  const expected = IMAGE_CONTENT_TYPES.find((type) => EXTENSION[type] === match[3])
  if (stored.contentType !== expected) return 'INVALID_TYPE'
  if (stored.sizeBytes <= 0 || stored.sizeBytes > MAX_IMAGE_BYTES) return 'TOO_LARGE'
  if (detected !== undefined && detected !== expected) return 'INVALID_CONTENT'
  return null
}
