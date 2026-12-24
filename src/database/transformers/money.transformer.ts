import type { ValueTransformer } from 'typeorm'

const INTEGER_PATTERN = /^-?\d+$/

interface MoneyTransformer extends ValueTransformer {
  to(value: bigint | null | undefined): string | null | undefined
  from(value: string | null | undefined): bigint | null
}

/**
 * Dinero en COP (`numeric(12,0)`, ADR-05) como `bigint` en TypeScript, nunca como `number`
 * de punto flotante. `pg` entrega los `numeric` como texto; aquí se valida que sean enteros.
 *
 * Uso: `@Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })`.
 */
export const moneyTransformer: MoneyTransformer = {
  to(value) {
    if (value === null || value === undefined) return value
    // TypeORM no valida tipos en tiempo de ejecución: se rechaza cualquier cosa que no sea bigint.
    if (typeof value !== 'bigint') throw new TypeError('Un monto en COP debe ser bigint')
    return value.toString()
  },
  from(value) {
    if (value === null || value === undefined) return null
    if (typeof value !== 'string' || !INTEGER_PATTERN.test(value)) {
      throw new TypeError('La base de datos devolvió un monto en COP no entero')
    }
    return BigInt(value)
  },
}
