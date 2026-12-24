/**
 * Motivos por los que el checkout está bloqueado. Equivale a `explainWhyCheckoutIsBlocked` y a
 * las validaciones de `confirmOrder` (components/checkout-experience.tsx), con sus mensajes.
 */
export type BlockerCode =
  | 'ADDRESS_REQUIRED'
  | 'CART_EMPTY'
  | 'RESTAURANT_CLOSED'
  | 'CITY_MISMATCH'
  | 'SCHEDULE_TOO_SOON'
  | 'SCHEDULE_TOO_FAR'
  | 'OUTSIDE_SCHEDULE'
  | 'ADDRESS_WITHOUT_LOCATION'
  | 'OUT_OF_COVERAGE'
  | 'NO_COURIER_AVAILABLE'
  | 'ITEMS_UNAVAILABLE'

export interface Blocker {
  code: BlockerCode
  message: string
  restaurantId?: string
}

/** Precedencia del mensaje principal (el frontend avisa un motivo a la vez, en este orden). */
export const BLOCKER_PRECEDENCE: readonly BlockerCode[] = [
  'ADDRESS_REQUIRED',
  'CART_EMPTY',
  'RESTAURANT_CLOSED',
  'CITY_MISMATCH',
  'SCHEDULE_TOO_SOON',
  'SCHEDULE_TOO_FAR',
  'OUTSIDE_SCHEDULE',
  'ADDRESS_WITHOUT_LOCATION',
  'OUT_OF_COVERAGE',
  'NO_COURIER_AVAILABLE',
  'ITEMS_UNAVAILABLE',
]

export const GLOBAL_BLOCKERS = {
  ADDRESS_REQUIRED: {
    code: 'ADDRESS_REQUIRED',
    message: 'Selecciona una dirección para continuar.',
  },
  CART_EMPTY: {
    code: 'CART_EMPTY',
    message: 'Agrega productos al carrito antes de confirmar el pedido.',
  },
} as const satisfies Record<string, Blocker>

export interface GroupFacts {
  restaurantId: string
  restaurantName: string
  /** Restaurante y su ciudad activos. */
  restaurantOpen: boolean
  /** null = no hay dirección elegida (se reporta como bloqueo global). */
  sameCity: boolean | null
  scheduled: boolean
  requestedAt: Date
  now: Date
  minNoticeMinutes: number
  maxScheduleDays: number
  availability: { ok: boolean; message: string }
  /** null = no hay dirección elegida. */
  hasLocation: boolean | null
  fee: bigint | null
  /** RN-06: hay un domiciliario disponible para recoger en el restaurante. */
  hasCourier: boolean
  hasUnavailableItems: boolean
}

const MINUTE = 60_000
const DAY = 86_400_000

/** Todos los motivos de un grupo (un restaurante), en orden de precedencia. */
export function groupBlockers(facts: GroupFacts): Blocker[] {
  const name = facts.restaurantName
  const blockers: Blocker[] = []
  const add = (code: BlockerCode, message: string) =>
    blockers.push({ code, message, restaurantId: facts.restaurantId })

  if (!facts.restaurantOpen) {
    add('RESTAURANT_CLOSED', `${name} está cerrado y no recibe domicilios en este momento.`)
  }
  if (facts.sameCity === false) {
    add('CITY_MISMATCH', `${name} está fuera de la ciudad de la dirección elegida.`)
  }
  if (facts.scheduled) {
    const time = facts.requestedAt.getTime()
    if (time < facts.now.getTime() + facts.minNoticeMinutes * MINUTE) {
      add(
        'SCHEDULE_TOO_SOON',
        `${name} requiere al menos ${facts.minNoticeMinutes} minutos de anticipación.`,
      )
    }
    if (time > facts.now.getTime() + facts.maxScheduleDays * DAY) {
      add('SCHEDULE_TOO_FAR', `${name} solo permite programar hasta ${facts.maxScheduleDays} días.`)
    }
  }
  // Un restaurante cerrado ya tiene su motivo; la disponibilidad lo repetiría.
  if (facts.restaurantOpen && !facts.availability.ok) {
    add('OUTSIDE_SCHEDULE', `No puedes confirmar todavía. ${name}: ${facts.availability.message}`)
  }
  if (facts.hasLocation === false) {
    add(
      'ADDRESS_WITHOUT_LOCATION',
      'Marca la ubicación de la dirección en el mapa para calcular el domicilio.',
    )
  } else if (facts.hasLocation && facts.fee === null) {
    add('OUT_OF_COVERAGE', `La dirección está fuera de la cobertura de ${name}.`)
  }
  if (!facts.hasCourier) {
    add('NO_COURIER_AVAILABLE', `No hay domiciliarios disponibles para ${name}.`)
  }
  if (facts.hasUnavailableItems) {
    add(
      'ITEMS_UNAVAILABLE',
      `Revisa tu carrito: hay productos de ${name} que ya no están disponibles.`,
    )
  }
  return blockers
}

/** El motivo que se muestra primero, con la precedencia del frontend entre todos los grupos. */
export function primaryBlocker(blockers: readonly Blocker[]): Blocker | null {
  for (const code of BLOCKER_PRECEDENCE) {
    const found = blockers.find((blocker) => blocker.code === code)
    if (found) return found
  }
  return null
}
