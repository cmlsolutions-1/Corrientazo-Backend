/** Una posición más vieja no se muestra al cliente (`trackingMaxAgeMs` de lib/tracking.ts). */
export const LOCATION_MAX_AGE_MS = 15 * 60_000
/** Tolerancia de reloj del teléfono hacia el futuro (la misma de `parseCourierPosition`). */
export const LOCATION_CLOCK_SKEW_MS = 60_000

/** ¿La posición tomada en `at` sigue vigente en `now`? */
export function isFreshLocation(at: Date | null, now: Date): at is Date {
  if (!at) return false
  const age = now.getTime() - at.getTime()
  return age <= LOCATION_MAX_AGE_MS && age >= -LOCATION_CLOCK_SKEW_MS
}
