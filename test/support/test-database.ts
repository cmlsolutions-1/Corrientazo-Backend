/// <reference types="vite/client" />
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { DataSource } from 'typeorm'
import { inject } from 'vitest'
import { buildDataSourceOptions } from '../../src/database/database.options.js'
import { MINIO_TEST_PASSWORD, MINIO_TEST_USER } from './minio-credentials.js'

// Vite resuelve los globs al compilar la prueba: cualquier migración o entidad nueva entra sola.
const migrationModules = import.meta.glob<Record<string, unknown>>(
  '../../src/database/migrations/*.ts',
  { eager: true },
)
const entityModules = import.meta.glob<Record<string, unknown>>('../../src/**/*.entity.ts', {
  eager: true,
})

type Constructor = abstract new (...args: never[]) => unknown

const classesOf = (modules: Record<string, Record<string, unknown>>): Constructor[] =>
  Object.values(modules).flatMap((exports) =>
    Object.values(exports).filter((value): value is Constructor => typeof value === 'function'),
  )

export const projectMigrations = classesOf(migrationModules)
export const projectEntities = classesOf(entityModules)

export interface TestDatabase {
  url: string
  /** DataSource con las migraciones y entidades del proyecto (las migraciones no se aplican solas). */
  dataSource: DataSource
  drop(): Promise<void>
}

async function admin<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: inject('postgresAdminUrl') })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/** Crea una base de datos vacía y exclusiva para un archivo de pruebas. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `test_${randomUUID().replaceAll('-', '')}`
  await admin((client) => client.query(`CREATE DATABASE ${name}`))
  const url = new URL(inject('postgresAdminUrl'))
  url.pathname = `/${name}`

  const dataSource = new DataSource(
    buildDataSourceOptions(
      { DATABASE_URL: url.toString() },
      { migrations: projectMigrations, entities: projectEntities },
    ),
  )
  await dataSource.initialize()

  return {
    url: url.toString(),
    dataSource,
    async drop() {
      if (dataSource.isInitialized) await dataSource.destroy()
      await admin((client) => client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
    },
  }
}

/** Variables mínimas válidas para arrancar `AppModule` en pruebas. */
export function testEnv(databaseUrl: string, overrides: Record<string, string> = {}) {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'warn',
    DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: 'test-only-access-secret-0123456789abcdef',
    // MinIO real (global-setup); un bucket por archivo, creado al arrancar la app.
    S3_ENDPOINT: inject('minioUrl'),
    S3_BUCKET: `test-${randomUUID().slice(0, 8)}`,
    S3_ACCESS_KEY_ID: MINIO_TEST_USER,
    S3_SECRET_ACCESS_KEY: MINIO_TEST_PASSWORD,
    AUTH_THROTTLE_LIMIT: '1000',
    AUTH_FAILURE_LIMIT: '1000',
    AUTH_RECOVERY_LIMIT: '1000',
    SENSITIVE_THROTTLE_IP_LIMIT: '1000',
    SENSITIVE_THROTTLE_USER_LIMIT: '1000',
    ...overrides,
  }
}
