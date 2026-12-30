import { z } from 'zod'

/** Una variable vacía en `.env` (`KEY=`) se trata como ausente. */
const optionalString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
)

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true')

/**
 * Integraciones de fases posteriores: opcionales en desarrollo y pruebas, obligatorias en
 * producción para que un despliegue incompleto falle al arrancar y no en la primera petición.
 */
const PRODUCTION_ONLY_KEYS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_MAPS_SERVER_KEY',
  'WOMPI_PUBLIC_KEY',
  'WOMPI_PRIVATE_KEY',
  'WOMPI_EVENTS_SECRET',
  'WOMPI_INTEGRITY_SECRET',
] as const

export const WOMPI_KEYS = [
  'WOMPI_PUBLIC_KEY',
  'WOMPI_PRIVATE_KEY',
  'WOMPI_EVENTS_SECRET',
  'WOMPI_INTEGRITY_SECRET',
] as const

/** Duración como `<n><s|m|h|d>` (p. ej. 15m, 30d); se entrega en milisegundos. */
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const
export function parseDuration(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value)
  if (!match) throw new Error('Duración inválida: ' + value)
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
}
const duration = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .refine((value) => /^[1-9]\d*[smhd]$/.test(value), 'debe ser una duración como 15m, 1h o 30d')
    .transform(parseDuration)

const nodeEnvSchema = z.enum(['development', 'test', 'production']).default('development')
const databaseUrlSchema = z.url({ protocol: /^postgres(ql)?$/ })

/** Lo mínimo para el CLI de migraciones y los seeds, que no necesitan secretos de la API. */
export const databaseEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: databaseUrlSchema,
})

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>

export const envSchema = z
  .object({
    NODE_ENV: nodeEnvSchema,
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    LOG_PRETTY: booleanString,
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url()).min(1)),

    DATABASE_URL: databaseUrlSchema,

    JWT_ACCESS_SECRET: z.string().min(32, 'debe tener al menos 32 caracteres'),
    JWT_ACCESS_TTL: duration('15m'),
    JWT_REFRESH_TTL: duration('30d'),
    PASSWORD_RESET_TTL: duration('1h'),
    INVITATION_TTL: duration('72h'),
    /** URL pública del frontend: base de los enlaces de recuperación e invitación. */
    APP_PUBLIC_URL: z.url().default('http://localhost:3000'),
    /**
     * Límite por IP de login y recuperación: holgado, para que una oficina o una red móvil detrás de
     * una sola IP no se bloquee. La protección contra fuerza bruta es por cuenta (AUTH_FAILURE_*).
     */
    AUTH_THROTTLE_LIMIT: z.coerce.number().int().min(1).default(100),
    AUTH_THROTTLE_TTL: duration('1m'),
    /** Intentos de login fallidos por correo + IP antes de bloquear esa combinación. */
    AUTH_FAILURE_LIMIT: z.coerce.number().int().min(1).default(5),
    AUTH_FAILURE_WINDOW: duration('15m'),
    /** Solicitudes de recuperación de contraseña por correo + IP. */
    AUTH_RECOVERY_LIMIT: z.coerce.number().int().min(1).default(5),
    AUTH_RECOVERY_WINDOW: duration('15m'),
    /** Mensajes del chat de un pedido por usuario en CHAT_MESSAGE_WINDOW (Fase 11, bloque B). */
    CHAT_MESSAGE_LIMIT: z.coerce.number().int().min(1).default(15),
    CHAT_MESSAGE_WINDOW: duration('1m'),
    /**
     * Secreto compartido con el intermediario de Next (`X-Proxy-Secret`). Solo con él la API toma
     * la IP del cliente de `X-Forwarded-For` aunque la petición no venga de TRUST_PROXY. Vacío =
     * desactivado.
     */
    TRUSTED_PROXY_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(32, 'debe tener al menos 32 caracteres').optional(),
    ),
    /**
     * Límite por IP y por usuario de las rutas sensibles (checkout, QR, reseñas, URL de subida y
     * webhook). Generoso: solo frena abusos. Contadores en memoria, por instancia.
     */
    SENSITIVE_THROTTLE_IP_LIMIT: z.coerce.number().int().min(1).default(120),
    SENSITIVE_THROTTLE_USER_LIMIT: z.coerce.number().int().min(1).default(30),
    SENSITIVE_THROTTLE_TTL: duration('1m'),
    /**
     * `trust proxy` de Express: `false` (por defecto, conexión directa), `true`, el número de
     * proxies delante de la API o una lista de IP/subredes. Sin esto, detrás de un proxy todas las
     * peticiones comparten la IP del proxy (rate limiting y `ip_address` de las sesiones).
     */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((value): boolean | number | string => {
        if (value === 'true') return true
        if (value === 'false' || value === '') return false
        return /^\d+$/.test(value) ? Number(value) : value
      }),
    /** Solo con NODE_ENV=development: el adaptador de correo de desarrollo registra los enlaces. */
    MAIL_DEV_LOG_LINKS: booleanString,

    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(3),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    /**
     * Endpoint con el que se firman las URL que usa el navegador (subida y lectura de fotos). En
     * docker-compose la API habla con `http://minio:9000`, que el navegador no resuelve. Por defecto,
     * S3_ENDPOINT.
     */
    S3_PUBLIC_ENDPOINT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url().optional(),
    ),
    /** Vida de la URL firmada para subir una foto. */
    S3_UPLOAD_URL_TTL: duration('5m'),
    /** Vida de las URL firmadas de lectura de las fotos de las reseñas. */
    S3_DOWNLOAD_URL_TTL: duration('10m'),
    /**
     * Vida de las URL firmadas de las imágenes del catálogo subidas al bucket (restaurante,
     * productos y promociones). Larga, para que una página abierta no pierda las imágenes. Máximo 7d.
     */
    S3_IMAGE_URL_TTL: duration('12h').refine(
      (ms) => ms <= 7 * 24 * 60 * 60 * 1000,
      'debe ser como máximo 7d (límite de las URL firmadas)',
    ),
    /** Crea el bucket al arrancar si no existe (desarrollo y pruebas; en producción ya existe). */
    S3_CREATE_BUCKET: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),

    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_MAPS_SERVER_KEY: optionalString,
    WOMPI_PUBLIC_KEY: optionalString,
    WOMPI_PRIVATE_KEY: optionalString,
    WOMPI_EVENTS_SECRET: optionalString,
    WOMPI_INTEGRITY_SECRET: optionalString,

    /** Pasarela de pagos: `fake` (simulador, por defecto en desarrollo y pruebas) o `wompi`. */
    PAYMENT_GATEWAY: z.enum(['fake', 'wompi']).default('fake'),
    /** API de Wompi: sandbox por defecto; producción es https://production.wompi.co/v1. */
    WOMPI_API_URL: z.url().default('https://sandbox.wompi.co/v1'),
    /** Un cobro PENDING más viejo que esto se marca expirado (valor provisional, ver D-12). */
    PAYMENT_PENDING_TTL: duration('1h'),
    /**
     * Antigüedad máxima del `timestamp` de un evento de la pasarela. Wompi reintenta hasta 24 h
     * después, así que el valor por defecto lo cubre (ver D-15).
     */
    PAYMENT_WEBHOOK_MAX_AGE: duration('25h'),
  })
  .superRefine((env, ctx) => {
    if (env.PAYMENT_GATEWAY === 'wompi') {
      for (const key of WOMPI_KEYS) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'es obligatoria con PAYMENT_GATEWAY=wompi',
          })
        }
      }
    }
    if (env.NODE_ENV !== 'production') return
    if (env.PAYMENT_GATEWAY === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_GATEWAY'],
        message: 'el simulador (fake) no se permite en producción',
      })
    }
    for (const key of PRODUCTION_ONLY_KEYS) {
      if (!env[key]) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'es obligatoria en producción' })
      }
    }
  })

export type Env = z.infer<typeof envSchema>

/**
 * Valida las variables de entorno. El mensaje de error lista solo los nombres de las variables
 * y el problema, nunca sus valores (pueden ser secretos).
 */
export function parseEnv(raw: Record<string, unknown>): Env {
  return parseWith(envSchema, raw)
}

export function parseDatabaseEnv(raw: Record<string, unknown>): DatabaseEnv {
  return parseWith(databaseEnvSchema, raw)
}

function parseWith<T extends z.ZodType>(schema: T, raw: Record<string, unknown>): z.infer<T> {
  const result = schema.safeParse(raw)
  if (result.success) return result.data
  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
    .join('\n')
  throw new Error(`Configuración inválida:\n${problems}`)
}
