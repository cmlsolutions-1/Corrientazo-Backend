import type { MealService } from '../entities/restaurant-meal-service.entity.js'
import { type AvailabilitySnapshot, checkAvailability } from './availability.js'

// Bogotá es UTC-5 todo el año (sin horario de verano).
const bogota = (isoLocal: string) => new Date(`${isoLocal}-05:00`)
// 2026-12-21 es lunes; 2026-12-27, domingo.
const MONDAY = '2026-12-21'
const SUNDAY = '2026-12-27'

function snapshot(overrides: Partial<AvailabilitySnapshot> = {}): AvailabilitySnapshot {
  const days = (weekdays: number[], opensAt: string, closesAt: string) =>
    weekdays.map((weekday) => ({ weekday, opensAt, closesAt }))
  return {
    restaurantActive: true,
    services: [
      {
        mealService: 'BREAKFAST',
        active: true,
        schedules: days([1, 2, 3, 4, 5, 6], '06:00:00', '11:00:00'),
      },
      {
        mealService: 'LUNCH',
        active: true,
        schedules: days([0, 1, 2, 3, 4, 5, 6], '11:00:00', '16:30:00'),
      },
      {
        mealService: 'DINNER',
        active: false,
        schedules: days([1, 2, 3, 4, 5, 6], '17:30:00', '22:00:00'),
      },
    ],
    ...overrides,
  }
}

const check = (services: MealService[], at: Date, snap = snapshot()) =>
  checkAvailability(snap, services, at)

describe('checkAvailability', () => {
  it('disponible dentro de la franja', () => {
    expect(check(['LUNCH'], bogota(`${MONDAY}T12:00`))).toEqual({
      ok: true,
      reason: 'AVAILABLE',
      message: 'Horario compatible',
    })
  })

  it('el inicio y el fin de la franja son inclusivos, al minuto (como el frontend)', () => {
    expect(check(['LUNCH'], bogota(`${MONDAY}T11:00`)).ok).toBe(true)
    expect(check(['LUNCH'], bogota(`${MONDAY}T16:30`)).ok).toBe(true)
    // Los segundos se descartan: 16:30:59 sigue siendo el minuto 16:30.
    expect(check(['LUNCH'], bogota(`${MONDAY}T16:30:59`)).ok).toBe(true)
    expect(check(['LUNCH'], bogota(`${MONDAY}T16:31`))).toMatchObject({
      ok: false,
      reason: 'OUT_OF_HOURS',
      message: 'Fuera de horario: almuerzos disponibles de 11:00 a 16:30.',
      mealService: 'LUNCH',
    })
    expect(check(['LUNCH'], bogota(`${MONDAY}T10:59`)).reason).toBe('OUT_OF_HOURS')
  })

  it('evalúa el día y la hora en Bogotá, no en UTC', () => {
    // Domingo 23:30 en Bogotá = lunes 04:30 UTC: el día es domingo, sin desayuno.
    const at = new Date('2026-12-28T04:30:00Z')
    expect(check(['BREAKFAST'], at)).toMatchObject({
      reason: 'DAY_NOT_OFFERED',
      message: 'El restaurante no ofrece desayunos el día seleccionado.',
    })
    // Lunes 06:00 en Bogotá = lunes 11:00 UTC.
    expect(check(['BREAKFAST'], new Date('2026-12-21T11:00:00Z')).ok).toBe(true)
  })

  it('cambio de día: la franja de cada día es independiente (ADR-13)', () => {
    const snap = snapshot({
      services: [
        {
          mealService: 'LUNCH',
          active: true,
          schedules: [
            { weekday: 0, opensAt: '12:00:00', closesAt: '15:00:00' },
            { weekday: 1, opensAt: '11:00:00', closesAt: '16:30:00' },
          ],
        },
      ],
    })
    expect(check(['LUNCH'], bogota(`${SUNDAY}T11:30`), snap)).toMatchObject({
      reason: 'OUT_OF_HOURS',
      message: 'Fuera de horario: almuerzos disponibles de 12:00 a 15:00.',
    })
    expect(check(['LUNCH'], bogota(`${MONDAY}T11:30`), snap).ok).toBe(true)
    // Medianoche: 00:00 del martes no tiene franja.
    expect(check(['LUNCH'], bogota('2026-12-22T00:00'), snap).reason).toBe('DAY_NOT_OFFERED')
  })

  it('servicio inactivo o inexistente', () => {
    expect(check(['DINNER'], bogota(`${MONDAY}T19:00`))).toMatchObject({
      reason: 'SERVICE_INACTIVE',
      message: 'El restaurante no está despachando cenas en este momento.',
    })
    const withoutBreakfast = snapshot({ services: [] })
    expect(check(['BREAKFAST'], bogota(`${MONDAY}T08:00`), withoutBreakfast).reason).toBe(
      'SERVICE_INACTIVE',
    )
  })

  it('restaurante inactivo: no disponible aunque el horario coincida', () => {
    expect(
      check(['LUNCH'], bogota(`${MONDAY}T12:00`), snapshot({ restaurantActive: false })),
    ).toEqual({
      ok: false,
      reason: 'RESTAURANT_INACTIVE',
      message: 'El restaurante está cerrado en este momento.',
    })
  })

  it('con varios servicios, todos deben estar disponibles; se informa el primero que falla', () => {
    expect(check(['BREAKFAST', 'LUNCH'], bogota(`${MONDAY}T11:00`)).ok).toBe(true)
    expect(check(['LUNCH', 'BREAKFAST'], bogota(`${MONDAY}T12:00`))).toMatchObject({
      reason: 'OUT_OF_HOURS',
      mealService: 'BREAKFAST',
    })
  })

  it('sin servicios pedidos está disponible (igual que el frontend)', () => {
    expect(check([], bogota(`${MONDAY}T03:00`)).ok).toBe(true)
    expect(check([], bogota(`${MONDAY}T03:00`), snapshot({ restaurantActive: false })).ok).toBe(
      false,
    )
  })
})
