import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Datos de referencia: tabla global de tarifas de domicilio (schema.sql §14, `config.rates` del
 * frontend). Corre en todos los ambientes. La edición por el admin es de la Fase 8.
 *
 * Son tramos globales (city_id NULL), identificados por su max_km; el INSERT ignora los que ya
 * existen (uq_delivery_fee_tier es NULLS NOT DISTINCT) y el `down` borra exactamente estos.
 */
const TIERS = [
  { maxKm: '2', fee: '4000' },
  { maxKm: '4', fee: '5000' },
  { maxKm: '6', fee: '6000' },
  { maxKm: '8', fee: '7000' },
  { maxKm: '10', fee: '8000' },
] as const

export class ReferenceDeliveryFeeTiers1798141200000 implements MigrationInterface {
  name = 'ReferenceDeliveryFeeTiers1798141200000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const tier of TIERS) {
      await queryRunner.query(
        `INSERT INTO delivery_fee_tier (city_id, max_km, fee) VALUES (NULL, $1, $2)
         ON CONFLICT ON CONSTRAINT uq_delivery_fee_tier DO NOTHING`,
        [tier.maxKm, tier.fee],
      )
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DELETE FROM delivery_fee_tier WHERE city_id IS NULL AND max_km = ANY($1::numeric[])',
      [TIERS.map((tier) => tier.maxKm)],
    )
  }
}
