import { Check, Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'

/**
 * Grupo del "menú al gusto" (schema.sql §4, `menu_option_group`). Catálogo global: sus filas son
 * datos de referencia (migración `ReferenceMenuOptionGroups`).
 */
@Entity({ name: 'menu_option_group' })
@Check('ck_menu_option_group_meal', `meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`)
@Unique('uq_menu_option_group', ['mealService', 'name'])
export class MenuOptionGroup {
  @PrimaryGeneratedColumn('identity', {
    type: 'smallint',
    generatedIdentity: 'ALWAYS',
    primaryKeyConstraintName: 'menu_option_group_pkey',
  })
  id: number

  @Column({ type: 'varchar', length: 10 })
  mealService: MealService

  @Column({ type: 'varchar', length: 40 })
  name: string

  @Column({ type: 'smallint' })
  sortOrder: number
}
