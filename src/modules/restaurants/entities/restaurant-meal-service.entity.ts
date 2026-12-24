import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { Restaurant } from './restaurant.entity.js'
import { ServiceSchedule } from './service-schedule.entity.js'

export const MEAL_SERVICES = ['BREAKFAST', 'LUNCH', 'DINNER'] as const
export type MealService = (typeof MEAL_SERVICES)[number]

/**
 * Servicio (desayuno, almuerzo o cena) que ofrece un restaurante, con su interruptor de activo
 * (schema.sql §3, `restaurant_service`). La clase no se llama `RestaurantService` para no
 * confundirla con un servicio de Nest.
 */
@Entity({ name: 'restaurant_service' })
@Check('ck_restaurant_service_meal', `meal_service IN ('BREAKFAST', 'LUNCH', 'DINNER')`)
@Unique('uq_restaurant_service', ['restaurantId', 'mealService'])
export class RestaurantMealService {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'restaurant_service_pkey' })
  id: string

  @Column({ type: 'uuid' })
  restaurantId: string

  @ManyToOne(() => Restaurant, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'restaurant_id',
    foreignKeyConstraintName: 'restaurant_service_restaurant_id_fkey',
  })
  restaurant?: Restaurant

  @Column({ type: 'varchar', length: 10 })
  mealService: MealService

  @Column({ type: 'boolean', default: true })
  active: boolean

  @OneToMany(() => ServiceSchedule, (schedule) => schedule.restaurantService)
  schedules?: Relation<ServiceSchedule[]>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_restaurant_service_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
