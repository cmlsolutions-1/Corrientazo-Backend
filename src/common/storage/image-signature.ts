/** Tipos de imagen que se aceptan en el bucket (reseñas y catálogo). */
export type ImageSignature = 'image/jpeg' | 'image/png' | 'image/webp'

/** Bytes del inicio del archivo que bastan para reconocer los tres formatos. */
export const IMAGE_SIGNATURE_BYTES = 12

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const startsWith = (bytes: Uint8Array, prefix: readonly number[], offset = 0) =>
  bytes.length >= offset + prefix.length && prefix.every((b, i) => bytes[offset + i] === b)
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))

/**
 * Tipo real de una imagen por su firma ("magic bytes"), sin creer en el tipo declarado al subirla:
 * JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`) o WebP (`RIFF····WEBP`). `null` = ninguno.
 * No decodifica la imagen: un archivo con una firma válida y el resto dañado pasa (el navegador
 * no lo mostrará); lo que se evita es guardar texto, HTML o ejecutables con extensión de imagen.
 */
export function detectImageType(bytes: Uint8Array): ImageSignature | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, PNG)) return 'image/png'
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp'
  return null
}
