import 'reflect-metadata'
import { DataSource } from 'typeorm'
import { parseDatabaseEnv } from '../../config/env.schema.js'
import { buildDataSourceOptions } from '../database.options.js'
import { seedDemoData } from './seed-demo-data.js'
import { seedDemoOrders } from './seed-orders.js'

/** `npm run seed`: siembra los datos de demostración. Nunca se ejecuta en producción. */
async function main(): Promise<void> {
  try {
    process.loadEnvFile()
  } catch {
    // Sin .env: se usan solo las variables del entorno.
  }
  const env = parseDatabaseEnv(process.env)
  if (env.NODE_ENV === 'production') {
    throw new Error('Los datos de demostración no se siembran con NODE_ENV=production')
  }
  const dataSource = await new DataSource(buildDataSourceOptions(env)).initialize()
  try {
    const summary = await seedDemoData(dataSource)
    // Los pedidos de demostración van aparte: las pruebas siembran sin pedidos.
    const orders = await seedDemoOrders(dataSource)
    console.log(
      JSON.stringify({ msg: 'Datos de demostración sembrados', inserted: { ...summary, orders } }),
    )
  } finally {
    await dataSource.destroy()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
