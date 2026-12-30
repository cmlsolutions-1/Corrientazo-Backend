import { randomUUID } from 'node:crypto'
import type { ImageSignature } from '../../common/storage/image-signature.js'
import type { StoredObject } from '../../common/storage/object-storage.js'
import type { OrderStatus } from '../ordering/entities/customer-order.entity.js'
import {
  MAX_PHOTO_BYTES,
  PHOTO_CONTENT_TYPES,
  type PhotoContentType,
} from './entities/review-photo.entity.js'

const EXTENSION: Record<PhotoContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const KEY_PATTERN = new RegExp(`^reviews/(${UUID})/${UUID}\\.(jpg|png|webp)$`)

/** Las fotos de cada cliente viven bajo su propio prefijo: así se verifica de quién son. */
export const photoKeyPrefix = (userId: string): string => `reviews/${userId}/`

export function newPhotoKey(userId: string, contentType: PhotoContentType, id = randomUUID()) {
  return `${photoKeyPrefix(userId)}${id}.${EXTENSION[contentType]}`
}

export type PhotoProblemReason =
  'NOT_OWNED' | 'NOT_UPLOADED' | 'INVALID_TYPE' | 'INVALID_CONTENT' | 'TOO_LARGE' | 'ALREADY_USED'

export interface PhotoProblem {
  index: number
  reason: PhotoProblemReason
}

/**
 * Tipo de contenido que corresponde a una clave del cliente, o `null` si la clave no tiene la
 * forma `reviews/<su id>/<uuid>.<ext>` (otra persona, otro prefijo o una ruta inventada).
 */
export function expectedContentType(key: string, userId: string): PhotoContentType | null {
  const match = KEY_PATTERN.exec(key)
  if (!match || match[1] !== userId.toLowerCase()) return null
  return PHOTO_CONTENT_TYPES.find((type) => EXTENSION[type] === match[2]) ?? null
}

export type PhotoCheck =
  | { ok: true; contentType: PhotoContentType; sizeBytes: number }
  | { ok: false; reason: PhotoProblemReason }

/**
 * Lo que de verdad quedó en el almacenamiento debe coincidir con lo que se firmó, y su contenido
 * (firma de los primeros bytes, `detected`) debe ser una imagen del mismo tipo: un texto subido
 * como image/png no pasa. `detected` undefined = todavía no se leyó el contenido.
 */
export function checkStoredPhoto(
  expected: PhotoContentType,
  stored: StoredObject | null,
  detected?: ImageSignature | null,
): PhotoCheck {
  if (!stored) return { ok: false, reason: 'NOT_UPLOADED' }
  if (stored.contentType !== expected) return { ok: false, reason: 'INVALID_TYPE' }
  if (stored.sizeBytes <= 0 || stored.sizeBytes > MAX_PHOTO_BYTES) {
    return { ok: false, reason: 'TOO_LARGE' }
  }
  if (detected !== undefined && detected !== expected) {
    return { ok: false, reason: 'INVALID_CONTENT' }
  }
  return { ok: true, contentType: expected, sizeBytes: stored.sizeBytes }
}

/** RN: solo el cliente del pedido y solo si está entregado (`null` = puede reseñar). */
export function reviewBlock(
  order: { customerId: string; status: OrderStatus } | null,
  userId: string,
): 'NOT_FOUND' | 'NOT_DELIVERED' | null {
  // El pedido de otro cliente no existe para quien pregunta.
  if (!order || order.customerId !== userId) return 'NOT_FOUND'
  return order.status === 'DELIVERED' ? null : 'NOT_DELIVERED'
}

/**
 * Nombre público del autor: nombre e inicial del apellido ("Camila R."). El frontend muestra el
 * nombre completo; en público se muestra menos (D-24).
 */
export function publicReviewerName(fullName: string | null | undefined): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'Cliente Corrientazo'
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`
}
