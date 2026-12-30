/** Metadatos de un objeto ya subido (lo que se verifica antes de aceptarlo). */
export interface StoredObject {
  contentType: string | null
  sizeBytes: number
}

/** URL firmada para que el navegador suba un archivo directo al almacenamiento. */
export interface PresignedUpload {
  url: string
  method: 'PUT'
  /** Encabezados que la subida debe enviar tal cual: forman parte de la firma. */
  headers: Record<string, string>
  expiresAt: Date
}

/**
 * Puerto del almacenamiento de objetos (S3 compatible; MinIO en local). Las pruebas pueden
 * reemplazar el adaptador; las e2e usan un MinIO real.
 */
export abstract class ObjectStorage {
  /** URL de subida que solo acepta ese tipo de contenido y ese tamaño exacto. */
  abstract presignUpload(
    key: string,
    contentType: string,
    sizeBytes: number,
  ): Promise<PresignedUpload>

  /** URL de lectura de vida corta (S3_DOWNLOAD_URL_TTL, o la vida dada en segundos). */
  abstract presignDownload(key: string, expiresInSeconds?: number): Promise<string>

  /** Metadatos del objeto, o `null` si no existe. */
  abstract stat(key: string): Promise<StoredObject | null>

  /**
   * Los primeros `length` bytes del objeto (menos si es más corto), o `null` si no existe. Sirve
   * para verificar el contenido real (firma de la imagen) sin descargar el archivo entero.
   */
  abstract readPrefix(key: string, length: number): Promise<Uint8Array | null>
}

/** El almacenamiento no respondió (red, credenciales o bucket): la petición no puede seguir. */
export class StorageUnavailableError extends Error {
  constructor(cause: unknown) {
    super('El almacenamiento de archivos no está disponible.', { cause })
    this.name = 'StorageUnavailableError'
  }
}
