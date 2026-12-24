import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Datos de referencia: grupos del "menú al gusto" (schema.sql §14, `groupsByService` de
 * `components/restaurant-offers.tsx`). Corre en todos los ambientes.
 *
 * El id es identity: se identifican por su clave natural (servicio, nombre), que es UNIQUE. El
 * `down` borra exactamente estas filas; si una opción de un restaurante las referencia, la FK lo
 * impide.
 */
const GROUPS: Record<'BREAKFAST' | 'LUNCH' | 'DINNER', readonly string[]> = {
  BREAKFAST: ['Base', 'Huevos', 'Proteína', 'Acompañamiento', 'Fruta', 'Bebida'],
  LUNCH: [
    'Entrada',
    'Sopa',
    'Base',
    'Proteína',
    'Grano',
    'Acompañamiento',
    'Ensalada',
    'Bebida',
    'Postre',
  ],
  DINNER: ['Entrada', 'Sopa', 'Base', 'Proteína', 'Acompañamiento', 'Ensalada', 'Bebida', 'Postre'],
}

const ROWS = Object.entries(GROUPS).flatMap(([mealService, names]) =>
  names.map((name, index) => ({ mealService, name, sortOrder: index + 1 })),
)

export class ReferenceMenuOptionGroups1798126800000 implements MigrationInterface {
  name = 'ReferenceMenuOptionGroups1798126800000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const row of ROWS) {
      await queryRunner.query(
        `INSERT INTO menu_option_group (meal_service, name, sort_order) VALUES ($1, $2, $3)
         ON CONFLICT ON CONSTRAINT uq_menu_option_group DO NOTHING`,
        [row.mealService, row.name, row.sortOrder],
      )
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const row of ROWS) {
      await queryRunner.query(
        'DELETE FROM menu_option_group WHERE meal_service = $1 AND name = $2',
        [row.mealService, row.name],
      )
    }
  }
}
