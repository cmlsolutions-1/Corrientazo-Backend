import type { EntityManager } from 'typeorm'

/** Ejecuta un INSERT … RETURNING y devuelve cuántas filas insertó (0 si ya existían). */
export async function insertReturningCount(
  manager: EntityManager,
  sql: string,
  params: unknown[],
): Promise<number> {
  const rows: unknown[] = await manager.query(sql, params)
  return rows.length
}
