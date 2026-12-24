import { join } from 'node:path'
import type { DataSourceOptions } from 'typeorm'
import type { Env } from '../config/env.schema.js'
import { SnakeNamingStrategy } from './snake-naming.strategy.js'

export const MIGRATIONS_TABLE = 'typeorm_migrations'

/** Migraciones compiladas (`dist/database/migrations`), que es lo que ejecuta el CLI. */
export const MIGRATIONS_GLOB = join(import.meta.dirname, 'migrations', '*.js')

type PostgresOptions = Extract<DataSourceOptions, { type: 'postgres' }>

/**
 * Opciones comunes de TypeORM para la app, el CLI de migraciones y los seeds.
 * `synchronize` es siempre `false`: el esquema solo cambia con migraciones versionadas.
 */
export function buildDataSourceOptions(
  env: Pick<Env, 'DATABASE_URL'>,
  overrides: Partial<PostgresOptions> = {},
): PostgresOptions {
  return {
    type: 'postgres',
    url: env.DATABASE_URL,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    migrationsRun: false,
    migrationsTableName: MIGRATIONS_TABLE,
    migrationsTransactionMode: 'each',
    // gen_random_uuid() (nativa desde PostgreSQL 13), igual que schema.sql; no uuid-ossp.
    uuidExtension: 'pgcrypto',
    // Sin esto TypeORM ejecuta CREATE EXTENSION pgcrypto al conectarse, fuera de las migraciones.
    // Las extensiones solo se crean en migraciones (ver DatabaseFoundations).
    installExtensions: false,
    entities: [],
    migrations: [],
    ...overrides,
  }
}
