import type { DataSource } from 'typeorm'
import { demoUsers } from '../src/database/seeds/demo-data.js'
import { seedDemoData } from '../src/database/seeds/seed-demo-data.js'
import {
  createTestDatabase,
  projectMigrations,
  type TestDatabase,
} from './support/test-database.js'

/** Tablas creadas hasta la Fase 1 (identidad). Crece fase a fase. */
const EXPECTED_TABLES = ['app_user', 'auth_refresh_token', 'password_reset_token', 'user_identity']

async function count(dataSource: DataSource, sql: string): Promise<number> {
  const [row] = await dataSource.query<Array<{ n: string }>>(sql)
  return Number(row.n)
}

async function tables(dataSource: DataSource): Promise<string[]> {
  const rows = await dataSource.query<Array<{ table_name: string }>>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       AND table_name <> 'typeorm_migrations'
     ORDER BY table_name`,
  )
  return rows.map((row) => row.table_name)
}

describe('Migraciones y seeds (e2e, PostgreSQL 16)', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await createTestDatabase()
  })

  afterAll(async () => {
    await database?.drop()
  })

  it('las migraciones crean las tablas de la fase, el trigger y la extensión citext', async () => {
    const { dataSource } = database
    const executed = await dataSource.runMigrations()
    expect(executed).toHaveLength(projectMigrations.length)

    expect(await tables(dataSource)).toEqual(EXPECTED_TABLES)
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'trg_app_user_updated_at'`,
      ),
    ).toBe(1)
    expect(
      await count(dataSource, `SELECT count(*) AS n FROM pg_extension WHERE extname = 'citext'`),
    ).toBe(1)
  })

  it('las entidades y las migraciones no divergen (equivale a migration:generate --check)', async () => {
    const pending = await database.dataSource.driver.createSchemaBuilder().log()
    expect(pending.upQueries.map((query) => query.query)).toEqual([])
  })

  it('las restricciones de schema.sql existen en la BD', async () => {
    const { dataSource } = database
    const constraints = await dataSource.query<Array<{ conname: string }>>(
      `SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
       WHERE t.relname IN ('app_user', 'user_identity', 'auth_refresh_token', 'password_reset_token')
       ORDER BY conname`,
    )
    expect(constraints.map((row) => row.conname)).toEqual(
      expect.arrayContaining([
        'ck_app_user_credentials',
        'ck_app_user_full_name',
        'ck_app_user_role',
        'uq_app_user_email',
        'uq_app_user_id_role',
        'ck_user_identity_provider',
        'uq_user_identity_subject',
        'uq_user_identity_user',
        'user_identity_user_id_fkey',
        'uq_auth_refresh_token_hash',
        'auth_refresh_token_user_id_fkey',
        'uq_password_reset_token_hash',
        'password_reset_token_user_id_fkey',
      ]),
    )
  })

  it('el trigger mantiene updated_at en los UPDATE en SQL', async () => {
    const { dataSource } = database
    await dataSource.query(
      `INSERT INTO app_user (email, full_name, role) VALUES ('t@example.com', 'Trigger', 'CUSTOMER')`,
    )
    await dataSource.query(
      `UPDATE app_user SET updated_at = '2000-01-01', full_name = 'Trigger 2' WHERE email = 't@example.com'`,
    )
    const [row] = await dataSource.query<Array<{ recent: boolean }>>(
      `SELECT updated_at > now() - interval '1 minute' AS recent FROM app_user WHERE email = 't@example.com'`,
    )
    expect(row.recent).toBe(true)
    await dataSource.query(`DELETE FROM app_user WHERE email = 't@example.com'`)
  })

  it('los seeds siembran los usuarios de demostración y son idempotentes', async () => {
    const { dataSource } = database
    const fastHasher = (plain: string) => Promise.resolve(`$argon2id$test$${plain.length}`)

    expect(await seedDemoData(dataSource, fastHasher)).toEqual({ users: demoUsers.length })
    expect(await seedDemoData(dataSource, fastHasher)).toEqual({ users: 0 })
    expect(await count(dataSource, 'SELECT count(*) AS n FROM app_user')).toBe(demoUsers.length)
  })

  it('las contraseñas sembradas con el hasher por defecto son argon2id', async () => {
    const { dataSource } = database
    await dataSource.query(`DELETE FROM app_user WHERE email = 'admin@corrientazo.demo'`)
    await seedDemoData(dataSource)
    const [admin] = await dataSource.query<Array<{ password_hash: string }>>(
      `SELECT password_hash FROM app_user WHERE email = 'admin@corrientazo.demo'`,
    )
    expect(admin.password_hash).toMatch(/^\$argon2id\$/)
  })

  it('el down de todas las migraciones deja la base de datos limpia', async () => {
    const { dataSource } = database
    for (let i = 0; i < projectMigrations.length; i++) await dataSource.undoLastMigration()

    expect(await tables(dataSource)).toEqual([])
    expect(
      await count(
        dataSource,
        `SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'`,
      ),
    ).toBe(0)
    expect(
      await count(dataSource, `SELECT count(*) AS n FROM pg_extension WHERE extname = 'citext'`),
    ).toBe(0)
    expect(await count(dataSource, 'SELECT count(*) AS n FROM typeorm_migrations')).toBe(0)

    await dataSource.runMigrations()
    expect(await tables(dataSource)).toEqual(EXPECTED_TABLES)
  })
})
