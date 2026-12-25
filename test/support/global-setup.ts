import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers'
import type { TestProject } from 'vitest/node'
import { MINIO_TEST_PASSWORD, MINIO_TEST_USER } from './minio-credentials.js'

declare module 'vitest' {
  export interface ProvidedContext {
    postgresAdminUrl: string
    minioUrl: string
  }
}

/**
 * Arranca un PostgreSQL 16 y un MinIO reales para toda la corrida e2e y los detiene al terminar.
 * Cada archivo usa su propia BD y su propio bucket.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [postgres, minio]: [StartedPostgreSqlContainer, StartedTestContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:16').withDatabase('postgres').start(),
    // La imagen de docker-compose (la oficial minio/minio ya no se publica en Docker Hub).
    new GenericContainer('cgr.dev/chainguard/minio:latest')
      .withCommand(['server', '/data'])
      .withEnvironment({
        MINIO_ROOT_USER: MINIO_TEST_USER,
        MINIO_ROOT_PASSWORD: MINIO_TEST_PASSWORD,
      })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/minio/health/live', 9000))
      .start(),
  ])
  project.provide('postgresAdminUrl', postgres.getConnectionUri())
  project.provide('minioUrl', `http://${minio.getHost()}:${minio.getMappedPort(9000)}`)
  return async () => {
    await Promise.all([postgres.stop(), minio.stop()])
  }
}
