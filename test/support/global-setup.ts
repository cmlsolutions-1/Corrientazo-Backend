import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    postgresAdminUrl: string
  }
}

/** Arranca un PostgreSQL 16 real para toda la corrida e2e y lo detiene al terminar. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:16')
    .withDatabase('postgres')
    .start()
  project.provide('postgresAdminUrl', container.getConnectionUri())
  return async () => {
    await container.stop()
  }
}
