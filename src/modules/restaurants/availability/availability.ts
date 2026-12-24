import { bogotaClock, minuteOfDay, toHourMinute } from '../../../common/time/bogota.js'
import type { MealService } from '../entities/restaurant-meal-service.entity.js'

/** Lo que la regla necesita saber de un restaurante; sin dependencias de Nest ni de TypeORM. */
export interface AvailabilitySnapshot {
  restaurantActive: boolean
  services: Array<{
    mealService: MealService
    active: boolean
    schedules: Array<{ weekday: number; opensAt: string; closesAt: string }>
  }>
}

export type AvailabilityReason =
  'AVAILABLE' | 'RESTAURANT_INACTIVE' | 'SERVICE_INACTIVE' | 'DAY_NOT_OFFERED' | 'OUT_OF_HOURS'

export interface AvailabilityResult {
  ok: boolean
  reason: AvailabilityReason
  /** Mensaje en español, el mismo que muestra el frontend. */
  message: string
  /** Servicio que no está disponible (si aplica). */
  mealService?: MealService
}

/** Nombre del servicio en minúsculas, como lo escribe el frontend (`category.toLowerCase()`). */
const LABEL: Record<MealService, string> = {
  BREAKFAST: 'desayunos',
  LUNCH: 'almuerzos',
  DINNER: 'cenas',
}

const unavailable = (
  reason: AvailabilityReason,
  message: string,
  mealService?: MealService,
): AvailabilityResult => ({ ok: false, reason, message, mealService })

/**
 * Equivalente servidor de `serviceAvailability` (frontend, `lib/corrientazo.ts`), con el horario
 * normalizado por día (ADR-13):
 * - La hora se evalúa en `America/Bogota`, al minuto (se descartan los segundos).
 * - La franja es inclusiva en ambos extremos: el frontend solo rechaza `minuto < inicio` o
 *   `minuto > fin`, así que a las 16:30 un almuerzo de 11:00 a 16:30 sigue disponible.
 * - Sin servicios pedidos, está disponible (igual que el frontend), salvo restaurante inactivo.
 * - Restaurante inactivo: el frontend no lo evalúa aquí (lo marca como "Restaurante cerrado" en
 *   el catálogo); el servidor lo rechaza primero, que es lo conservador.
 */
export function checkAvailability(
  snapshot: AvailabilitySnapshot,
  mealServices: readonly MealService[],
  at: Date,
): AvailabilityResult {
  if (!snapshot.restaurantActive) {
    return unavailable('RESTAURANT_INACTIVE', 'El restaurante está cerrado en este momento.')
  }
  const requested = [...new Set(mealServices)]
  if (!requested.length) {
    return { ok: true, reason: 'AVAILABLE', message: 'Servicio disponible' }
  }
  const clock = bogotaClock(at)
  for (const mealService of requested) {
    const label = LABEL[mealService]
    const service = snapshot.services.find((item) => item.mealService === mealService)
    if (!service?.active) {
      return unavailable(
        'SERVICE_INACTIVE',
        `El restaurante no está despachando ${label} en este momento.`,
        mealService,
      )
    }
    const schedule = service.schedules.find((item) => item.weekday === clock.weekday)
    if (!schedule) {
      return unavailable(
        'DAY_NOT_OFFERED',
        `El restaurante no ofrece ${label} el día seleccionado.`,
        mealService,
      )
    }
    if (
      clock.minuteOfDay < minuteOfDay(schedule.opensAt) ||
      clock.minuteOfDay > minuteOfDay(schedule.closesAt)
    ) {
      return unavailable(
        'OUT_OF_HOURS',
        `Fuera de horario: ${label} disponibles de ${toHourMinute(schedule.opensAt)} a ${toHourMinute(schedule.closesAt)}.`,
        mealService,
      )
    }
  }
  return { ok: true, reason: 'AVAILABLE', message: 'Horario compatible' }
}
