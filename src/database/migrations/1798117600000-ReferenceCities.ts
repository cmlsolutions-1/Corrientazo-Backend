import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Datos de referencia: ciudades donde opera la plataforma (schema.sql §14). Corre en todos los
 * ambientes.
 *
 * Los UUID son fijos (son los que generaba el seed de la Fase 2 con `demoId('city-…')`), para que
 * las bases ya sembradas y las FK existentes sigan siendo válidas. Por eso el INSERT ignora las
 * filas que ya existen. Están escritos aquí y no se importan del seed: una migración no debe
 * cambiar si cambia otro código.
 *
 * El `down` borra exactamente estas filas; si algún restaurante las referencia, la FK lo impide
 * (no se pierden datos en silencio).
 */
const CITIES = [
  { id: '4779d7bf-e0d4-50c4-ab81-2ac52d96496c', name: 'Armenia', department: 'Quindío' },
  { id: '9182f582-02ca-5d9f-abf7-d4e831e599d0', name: 'Pereira', department: 'Risaralda' },
  { id: 'a06c925f-154d-510a-8355-99baa89e4dad', name: 'Manizales', department: 'Caldas' },
] as const

export class ReferenceCities1798117600000 implements MigrationInterface {
  name = 'ReferenceCities1798117600000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const city of CITIES) {
      await queryRunner.query(
        'INSERT INTO city (id, name, department) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [city.id, city.name, city.department],
      )
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DELETE FROM city WHERE id = ANY($1::uuid[])', [
      CITIES.map((city) => city.id),
    ])
  }
}
