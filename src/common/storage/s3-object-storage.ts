import {
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Env } from '../../config/env.schema.js'
import {
  ObjectStorage,
  type PresignedUpload,
  type StoredObject,
  StorageUnavailableError,
} from './object-storage.js'

const NOT_FOUND = new Set(['NotFound', 'NoSuchKey', 'NoSuchBucket'])
const BUCKET_ATTEMPTS = 6

/**
 * Adaptador S3 (MinIO en local). Usa dos clientes: uno habla con el almacenamiento desde la API
 * (S3_ENDPOINT) y el otro solo firma las URL que usa el navegador (S3_PUBLIC_ENDPOINT); firmar no
 * hace llamadas de red. Nunca registra las URL firmadas (llevan la firma).
 */
@Injectable()
export class S3ObjectStorage
  extends ObjectStorage
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('ObjectStorage')
  private readonly bucket: string
  private readonly client: S3Client
  private readonly signer: S3Client
  private readonly uploadTtlSeconds: number
  private readonly downloadTtlSeconds: number
  private readonly createBucket: boolean

  constructor(config: ConfigService<Env, true>) {
    super()
    const endpoint = config.get('S3_ENDPOINT', { infer: true })
    const base = {
      region: config.get('S3_REGION', { infer: true }),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY_ID', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
      },
      // Sin checksums automáticos: una URL firmada con un checksum fijo no sirve para otro archivo.
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    }
    this.bucket = config.get('S3_BUCKET', { infer: true })
    this.client = new S3Client({ ...base, endpoint })
    this.signer = new S3Client({
      ...base,
      endpoint: config.get('S3_PUBLIC_ENDPOINT', { infer: true }) ?? endpoint,
    })
    this.uploadTtlSeconds = Math.floor(config.get('S3_UPLOAD_URL_TTL', { infer: true }) / 1000)
    this.downloadTtlSeconds = Math.floor(config.get('S3_DOWNLOAD_URL_TTL', { infer: true }) / 1000)
    this.createBucket = config.get('S3_CREATE_BUCKET', { infer: true })
  }

  /**
   * Crea el bucket si no existe (S3_CREATE_BUCKET), con unos reintentos porque en docker-compose
   * MinIO puede tardar en aceptar conexiones. Si no lo logra, la API arranca igual: las reseñas con
   * fotos responderán 503 hasta que el almacenamiento esté disponible.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.createBucket) return
    for (let attempt = 1; attempt <= BUCKET_ATTEMPTS; attempt++) {
      try {
        await this.ensureBucket()
        return
      } catch (error) {
        if (attempt === BUCKET_ATTEMPTS) {
          this.logger.error({
            msg: 'No se pudo verificar o crear el bucket de archivos',
            bucket: this.bucket,
            error: error instanceof Error ? error.name : 'Error',
          })
          return
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 500))
      }
    }
  }

  onModuleDestroy(): void {
    this.client.destroy()
    this.signer.destroy()
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }))
      return
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
    await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }))
    this.logger.log({ msg: 'Bucket de archivos creado', bucket: this.bucket })
  }

  async presignUpload(
    key: string,
    contentType: string,
    sizeBytes: number,
  ): Promise<PresignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: sizeBytes,
    })
    const url = await getSignedUrl(this.signer, command, {
      expiresIn: this.uploadTtlSeconds,
      // Tipo y tamaño quedan firmados: una subida con otros valores es rechazada por S3.
      signableHeaders: new Set(['content-type', 'content-length']),
    })
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': contentType, 'Content-Length': String(sizeBytes) },
      expiresAt: new Date(Date.now() + this.uploadTtlSeconds * 1000),
    }
  }

  presignDownload(key: string, expiresInSeconds?: number): Promise<string> {
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds ?? this.downloadTtlSeconds,
    })
  }

  async readPrefix(key: string, length: number): Promise<Uint8Array | null> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${length - 1}` }),
      )
      return object.Body ? await object.Body.transformToByteArray() : new Uint8Array()
    } catch (error) {
      if (isNotFound(error)) return null
      // Un objeto vacío no admite un rango: no es una imagen.
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 416) {
        return new Uint8Array()
      }
      throw new StorageUnavailableError(error)
    }
  }

  async stat(key: string): Promise<StoredObject | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      return { contentType: head.ContentType ?? null, sizeBytes: head.ContentLength ?? 0 }
    } catch (error) {
      if (isNotFound(error)) return null
      throw new StorageUnavailableError(error)
    }
  }
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (NOT_FOUND.has(error.name) || error.$metadata.httpStatusCode === 404)
  )
}
