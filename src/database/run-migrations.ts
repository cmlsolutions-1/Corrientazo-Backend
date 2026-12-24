import 'reflect-metadata'
import { DataSource } from 'typeorm'
import { parseDatabaseEnv } from '../config/env.schema.js'
import { buildDataSourceOptions, MIGRATIONS_GLOB } from './database.options.js'

/**
 * Aplica las migraciones pendientes al arrancar el contenedor. A diferencia del CLI de TypeORM,
 * no imprime el SQL ni sus parámetros: solo el nombre de cada migración aplicada.
 */
async function main(): Promise<void> {
  const env = parseDatabaseEnv(process.env)
  const dataSource = await new DataSource(
    buildDataSourceOptions(env, { migrations: [MIGRATIONS_GLOB], logging: ['error'] }),
  ).initialize()
  try {
    const executed = await dataSource.runMigrations()
    console.log(
      JSON.stringify({
        msg: executed.length ? 'Migraciones aplicadas' : 'Sin migraciones pendientes',
        migrations: executed.map((migration) => migration.name),
      }),
    )
  } finally {
    await dataSource.destroy()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
