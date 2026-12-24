import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { EntityManager, Repository } from 'typeorm'
import { toHourMinute } from '../../common/time/bogota.js'
import type { MealServiceScheduleDto } from './dto/services.dto.js'
import { MEAL_SERVICES, RestaurantMealService } from './entities/restaurant-meal-service.entity.js'
import { ServiceSchedule } from './entities/service-schedule.entity.js'

/** Lectura y reemplazo de los servicios y franjas de un restaurante. */
@Injectable()
export class RestaurantServicesRepository {
  constructor(
    @InjectRepository(RestaurantMealService)
    private readonly services: Repository<RestaurantMealService>,
  ) {}

  /**
   * Los tres servicios en orden (desayuno, almuerzo, cena), con sus franjas por día. Un servicio
   * sin fila en la BD se devuelve inactivo y sin franjas: el panel del frontend siempre muestra
   * los tres.
   */
  async findAll(restaurantId: string): Promise<MealServiceScheduleDto[]> {
    const rows = await this.services.find({
      where: { restaurantId },
      relations: { schedules: true },
      order: { schedules: { weekday: 'ASC' } },
    })
    return MEAL_SERVICES.map((mealService) => {
      const row = rows.find((item) => item.mealService === mealService)
      return {
        mealService,
        active: row?.active ?? false,
        schedules: (row?.schedules ?? []).map((slot) => ({
          weekday: slot.weekday,
          opensAt: toHourMinute(slot.opensAt),
          closesAt: toHourMinute(slot.closesAt),
        })),
      }
    })
  }

  /** Reemplaza el estado y las franjas de los servicios enviados (dentro de la transacción). */
  async replace(
    manager: EntityManager,
    restaurantId: string,
    services: readonly MealServiceScheduleDto[],
  ): Promise<void> {
    for (const service of services) {
      const [row] = await manager.query<Array<{ id: string }>>(
        `INSERT INTO restaurant_service (restaurant_id, meal_service, active)
         VALUES ($1, $2, $3)
         ON CONFLICT ON CONSTRAINT uq_restaurant_service DO UPDATE SET active = EXCLUDED.active
         RETURNING id`,
        [restaurantId, service.mealService, service.active],
      )
      await manager.delete(ServiceSchedule, { restaurantServiceId: row.id })
      if (service.schedules.length) {
        await manager.insert(
          ServiceSchedule,
          service.schedules.map((slot) => ({
            restaurantServiceId: row.id,
            weekday: slot.weekday,
            opensAt: slot.opensAt,
            closesAt: slot.closesAt,
          })),
        )
      }
    }
  }
}
