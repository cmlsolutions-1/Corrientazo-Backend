import { parseEnv } from './env.schema.js'

const base = {
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'reviews',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
}

const productionIntegrations = {
  GOOGLE_CLIENT_ID: 'google-client',
  GOOGLE_MAPS_SERVER_KEY: 'maps-key',
  WOMPI_PUBLIC_KEY: 'pub_test',
  WOMPI_PRIVATE_KEY: 'prv_test',
  WOMPI_EVENTS_SECRET: 'events',
  WOMPI_INTEGRITY_SECRET: 'integrity',
  PAYMENT_GATEWAY: 'wompi',
}

describe('parseEnv', () => {
  it('aplica los valores por defecto en desarrollo', () => {
    const env = parseEnv(base)
    expect(env.NODE_ENV).toBe('development')
    expect(env.PORT).toBe(3001)
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000'])
    expect(env.JWT_ACCESS_TTL).toBe(15 * 60_000)
    expect(env.JWT_REFRESH_TTL).toBe(30 * 86_400_000)
    expect(env.AUTH_THROTTLE_LIMIT).toBe(100)
    expect(env.AUTH_FAILURE_LIMIT).toBe(5)
    expect(env.AUTH_FAILURE_WINDOW).toBe(15 * 60_000)
    expect(env.AUTH_RECOVERY_LIMIT).toBe(5)
    expect(env.TRUSTED_PROXY_SECRET).toBeUndefined()
    expect(env.S3_FORCE_PATH_STYLE).toBe(true)
    expect(env.WOMPI_PRIVATE_KEY).toBeUndefined()
    expect(env.PAYMENT_GATEWAY).toBe('fake')
    expect(env.WOMPI_API_URL).toBe('https://sandbox.wompi.co/v1')
    expect(env.PAYMENT_PENDING_TTL).toBe(60 * 60_000)
    expect(env.PAYMENT_WEBHOOK_MAX_AGE).toBe(25 * 3_600_000)
    expect(env.SENSITIVE_THROTTLE_IP_LIMIT).toBe(120)
    expect(env.SENSITIVE_THROTTLE_USER_LIMIT).toBe(30)
    expect(env.TRUST_PROXY).toBe(false)
    expect(env.S3_PUBLIC_ENDPOINT).toBeUndefined()
    expect(env.S3_UPLOAD_URL_TTL).toBe(5 * 60_000)
    expect(env.S3_DOWNLOAD_URL_TTL).toBe(10 * 60_000)
    expect(env.S3_CREATE_BUCKET).toBe(true)
  })

  it.each([
    ['true', true],
    ['false', false],
    ['1', 1],
    ['loopback, 10.0.0.0/8', 'loopback, 10.0.0.0/8'],
  ])('TRUST_PROXY=%s se entrega a Express como %s', (value, expected) => {
    expect(parseEnv({ ...base, TRUST_PROXY: value }).TRUST_PROXY).toEqual(expected)
  })

  it('acepta varios orígenes de CORS separados por coma', () => {
    const env = parseEnv({
      ...base,
      CORS_ORIGINS: 'http://localhost:3000, https://app.example.com',
    })
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'https://app.example.com'])
  })

  it('trata las variables vacías como ausentes', () => {
    expect(parseEnv({ ...base, WOMPI_PUBLIC_KEY: '' }).WOMPI_PUBLIC_KEY).toBeUndefined()
  })

  it('falla si falta una variable obligatoria, sin mostrar valores', () => {
    const { DATABASE_URL: _omitted, ...rest } = base
    expect(() => parseEnv({ ...rest, JWT_ACCESS_SECRET: 'corto' })).toThrow(
      /DATABASE_URL[\s\S]*JWT_ACCESS_SECRET/,
    )
    expect(() => parseEnv({ ...rest, JWT_ACCESS_SECRET: 'corto' })).not.toThrow(/corto/)
  })

  it('rechaza duraciones mal formadas', () => {
    expect(() => parseEnv({ ...base, JWT_ACCESS_TTL: '15 minutos' })).toThrow(/JWT_ACCESS_TTL/)
    expect(() => parseEnv({ ...base, JWT_ACCESS_TTL: '0m' })).toThrow(/JWT_ACCESS_TTL/)
  })

  it('rechaza una DATABASE_URL que no sea de PostgreSQL', () => {
    expect(() => parseEnv({ ...base, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    )
  })

  it('exige las integraciones de fases posteriores en producción', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /WOMPI_PRIVATE_KEY: es obligatoria en producción/,
    )
    expect(parseEnv({ ...base, ...productionIntegrations, NODE_ENV: 'production' }).NODE_ENV).toBe(
      'production',
    )
  })

  it('prohíbe el simulador de pagos en producción', () => {
    expect(() =>
      parseEnv({
        ...base,
        ...productionIntegrations,
        PAYMENT_GATEWAY: 'fake',
        NODE_ENV: 'production',
      }),
    ).toThrow(/PAYMENT_GATEWAY: el simulador \(fake\) no se permite en producción/)
  })

  it('exige las llaves de Wompi con PAYMENT_GATEWAY=wompi, también fuera de producción', () => {
    expect(() => parseEnv({ ...base, PAYMENT_GATEWAY: 'wompi' })).toThrow(
      /WOMPI_EVENTS_SECRET: es obligatoria con PAYMENT_GATEWAY=wompi/,
    )
    const { NODE_ENV: _ignored, ...keys } = { NODE_ENV: '', ...productionIntegrations }
    expect(parseEnv({ ...base, ...keys }).PAYMENT_GATEWAY).toBe('wompi')
  })

  it('rechaza una pasarela desconocida', () => {
    expect(() => parseEnv({ ...base, PAYMENT_GATEWAY: 'stripe' })).toThrow(/PAYMENT_GATEWAY/)
  })
})
