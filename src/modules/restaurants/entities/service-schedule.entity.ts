import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from 'typeorm'
import { RestaurantMealService } from './restaurant-meal-service.entity.js'

/** Franja de un servicio en un día de la semana (schema.sql §3, `service_schedule`; ADR-13). */
// Relation<> evita que la metadata de decoradores lea la clase antes de inicializarse (import
// circular en ESM).
@Entity({ name: 'service_schedule' })
@Check('ck_service_schedule_weekday', 'weekday BETWEEN 0 AND 6')
@Check('ck_service_schedule_range', 'opens_at < closes_at')
@Unique('uq_service_schedule_day', ['restaurantServiceId', 'weekday'])
export class ServiceSchedule {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'service_schedule_pkey' })
  id: string

  @Column({ type: 'uuid' })
  restaurantServiceId: string

  @ManyToOne(() => RestaurantMealService, (service) => service.schedules, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'restaurant_service_id',
    foreignKeyConstraintName: 'service_schedule_restaurant_service_id_fkey',
  })
  restaurantService?: Relation<RestaurantMealService>

  /** 0 = domingo … 6 = sábado (igual que el frontend). */
  @Column({ type: 'smallint' })
  weekday: number

  /** `HH:MM:SS` tal como lo entrega PostgreSQL. */
  @Column({ type: 'time' })
  opensAt: string

  @Column({ type: 'time' })
  closesAt: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_service_schedule_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
