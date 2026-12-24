import { minuteOfDay } from '../../common/time/bogota.js'
import type { MealService } from './entities/restaurant-meal-service.entity.js'

export interface ServiceScheduleInput {
  mealService: MealService
  active: boolean
  schedules: Array<{ weekday: number; opensAt: string; closesAt: string }>
}

export interface ScheduleIssue {
  field: string
  messages: string[]
}

/**
 * Reglas de `ServiceSchedulePanel.save()` del frontend, adaptadas a una franja por día:
 * - un servicio activo necesita al menos un día;
 * - cada franja termina después de empezar. El frontend solo lo exige a los servicios activos,
 *   pero la BD (`ck_service_schedule_range`) lo exige a toda franja guardada, así que aquí
 *   también se valida en los inactivos.
 * Además, sin servicios ni días repetidos (`uq_restaurant_service`, `uq_service_schedule_day`).
 */
export function findScheduleIssues(services: readonly ServiceScheduleInput[]): ScheduleIssue[] {
  const issues: ScheduleIssue[] = []
  const seen = new Set<MealService>()
  services.forEach((service, index) => {
    const path = `services.${index}`
    if (seen.has(service.mealService)) {
      issues.push({ field: `${path}.mealService`, messages: ['El servicio está repetido.'] })
    }
    seen.add(service.mealService)
    if (service.active && service.schedules.length === 0) {
      issues.push({
        field: `${path}.schedules`,
        messages: ['Un servicio activo necesita al menos un día.'],
      })
    }
    const days = new Set<number>()
    service.schedules.forEach((slot, slotIndex) => {
      const slotPath = `${path}.schedules.${slotIndex}`
      if (days.has(slot.weekday)) {
        issues.push({
          field: `${slotPath}.weekday`,
          messages: ['Solo puede haber una franja por día.'],
        })
      }
      days.add(slot.weekday)
      if (minuteOfDay(slot.opensAt) >= minuteOfDay(slot.closesAt)) {
        issues.push({
          field: `${slotPath}.closesAt`,
          messages: ['La hora final debe ser posterior a la inicial.'],
        })
      }
    })
  })
  return issues
}
