import { GLOBAL_BLOCKERS, type GroupFacts, groupBlockers, primaryBlocker } from './quote-rules.js'

const NOW = new Date('2026-12-24T10:00:00-05:00')
const facts = (overrides: Partial<GroupFacts> = {}): GroupFacts => ({
  restaurantId: 'r1',
  restaurantName: 'Cocina de Doña María',
  restaurantOpen: true,
  sameCity: true,
  scheduled: false,
  requestedAt: NOW,
  now: NOW,
  minNoticeMinutes: 35,
  maxScheduleDays: 7,
  availability: { ok: true, message: 'Horario compatible' },
  hasLocation: true,
  fee: 4000n,
  hasCourier: true,
  hasUnavailableItems: false,
  ...overrides,
})
const codes = (overrides: Partial<GroupFacts>) => groupBlockers(facts(overrides)).map((b) => b.code)
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

describe('groupBlockers', () => {
  it('sin problemas no hay motivos', () => {
    expect(groupBlockers(facts())).toEqual([])
  })

  it('programado: exige la anticipación mínima (el límite cuenta como válido)', () => {
    expect(codes({ scheduled: true, requestedAt: at(34) })).toEqual(['SCHEDULE_TOO_SOON'])
    expect(codes({ scheduled: true, requestedAt: at(35) })).toEqual([])
  })

  it('programado: no más allá de maxScheduleDays (el límite cuenta como válido)', () => {
    expect(codes({ scheduled: true, requestedAt: at(7 * 1440) })).toEqual([])
    expect(codes({ scheduled: true, requestedAt: at(7 * 1440 + 1) })).toEqual(['SCHEDULE_TOO_FAR'])
  })

  it('para entrega inmediata no aplica la anticipación', () => {
    expect(codes({ scheduled: false, requestedAt: NOW })).toEqual([])
  })

  it('fuera de horario usa el mensaje del frontend', () => {
    const [blocker] = groupBlockers(
      facts({
        availability: {
          ok: false,
          message: 'Fuera de horario: almuerzos disponibles de 11:00 a 16:30.',
        },
      }),
    )
    expect(blocker).toEqual({
      code: 'OUTSIDE_SCHEDULE',
      restaurantId: 'r1',
      message:
        'No puedes confirmar todavía. Cocina de Doña María: Fuera de horario: almuerzos disponibles de 11:00 a 16:30.',
    })
  })

  it('un restaurante cerrado no repite el motivo de horario', () => {
    expect(
      codes({ restaurantOpen: false, availability: { ok: false, message: 'cerrado' } }),
    ).toEqual(['RESTAURANT_CLOSED'])
  })

  it('cobertura, ubicación, ciudad e inventario', () => {
    expect(codes({ fee: null })).toEqual(['OUT_OF_COVERAGE'])
    expect(codes({ hasLocation: false, fee: null })).toEqual(['ADDRESS_WITHOUT_LOCATION'])
    expect(codes({ sameCity: false })).toEqual(['CITY_MISMATCH'])
    expect(codes({ hasUnavailableItems: true })).toEqual(['ITEMS_UNAVAILABLE'])
    // Sin dirección elegida no se evalúan ni ciudad ni cobertura (es un motivo global).
    expect(codes({ sameCity: null, hasLocation: null, fee: null })).toEqual([])
  })

  it('sin domiciliario disponible bloquea (RN-06), con el mensaje del frontend', () => {
    expect(groupBlockers(facts({ hasCourier: false }))).toEqual([
      {
        code: 'NO_COURIER_AVAILABLE',
        message: 'No hay domiciliarios disponibles para Cocina de Doña María.',
        restaurantId: 'r1',
      },
    ])
  })
})

describe('primaryBlocker', () => {
  it('sigue la precedencia de explainWhyCheckoutIsBlocked entre todos los grupos', () => {
    const second = groupBlockers(facts({ restaurantId: 'r2', restaurantOpen: false }))
    const first = groupBlockers(facts({ fee: null }))
    expect(primaryBlocker([...first, ...second])?.code).toBe('RESTAURANT_CLOSED')
    expect(primaryBlocker([...first, GLOBAL_BLOCKERS.ADDRESS_REQUIRED])?.code).toBe(
      'ADDRESS_REQUIRED',
    )
    expect(primaryBlocker([])).toBeNull()
  })
})
