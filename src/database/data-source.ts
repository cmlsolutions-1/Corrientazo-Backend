import 'reflect-metadata'
import { DataSource } from 'typeorm'
import { parseDatabaseEnv } from '../config/env.schema.js'
import { buildDataSourceOptions, MIGRATIONS_GLOB } from './database.options.js'

/**
 * DataSource para el CLI de TypeORM (`npm run migration:*`). Se usa compilado desde `dist/`.
 * Lee `.env` si existe; las variables del entorno tienen prioridad.
 */
try {
  process.loadEnvFile()
} catch {
  // Sin .env: se usan solo las variables del entorno.
}

export default new DataSource(
  buildDataSourceOptions(parseDatabaseEnv(process.env), {
    entities: [`${import.meta.dirname}/../**/*.entity.js`],
    migrations: [MIGRATIONS_GLOB],
  }),
)
