import type { MigrationInterface, QueryRunner } from 'typeorm'

/** schema.sql §14: el checkout recauda solo por Wompi (checkout-experience.tsx). */
const WOMPI = { code: 'WOMPI', label: 'Wompi', channel: 'GATEWAY', sortOrder: 1 } as const

/** schema.sql §14: `config.foodCommissionPct` / `deliveryCommissionPct` (regla global). */
const GLOBAL_RULE = {
  foodPct: '15.00',
  deliveryPct: '10.00',
  effectiveFrom: '2026-01-01T00:00:00-05:00',
} as const

/**
 * Datos de referencia de la Fase 5 (schema.sql §14): el medio de pago WOMPI y la regla global de
 * comisiones. Corre en todos los ambientes, es idempotente y su `down` borra exactamente estas filas.
 *
 * `commission_rule` es de solo inserción: el `down` desactiva su trigger solo para borrar la fila
 * que insertó esta migración.
 */
export class ReferencePlatformConfig1798144400000 implements MigrationInterface {
  name = 'ReferencePlatformConfig1798144400000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO platform_payment_method (code, label, channel, sort_order)
       VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO NOTHING`,
      [WOMPI.code, WOMPI.label, WOMPI.channel, WOMPI.sortOrder],
    )
    await queryRunner.query(
      `INSERT INTO commission_rule (city_id, food_commission_pct, delivery_commission_pct,
                                    effective_from)
       VALUES (NULL, $1, $2, $3)
       ON CONFLICT ON CONSTRAINT uq_commission_rule DO NOTHING`,
      [GLOBAL_RULE.foodPct, GLOBAL_RULE.deliveryPct, GLOBAL_RULE.effectiveFrom],
    )
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE commission_rule DISABLE TRIGGER trg_commission_rule_immutable',
    )
    await queryRunner.query(
      'DELETE FROM commission_rule WHERE city_id IS NULL AND effective_from = $1',
      [GLOBAL_RULE.effectiveFrom],
    )
    await queryRunner.query(
      'ALTER TABLE commission_rule ENABLE TRIGGER trg_commission_rule_immutable',
    )
    await queryRunner.query('DELETE FROM platform_payment_method WHERE code = $1', [WOMPI.code])
  }
}
