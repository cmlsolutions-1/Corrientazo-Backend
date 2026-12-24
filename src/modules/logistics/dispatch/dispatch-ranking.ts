/** Peso de cada pedido activo en el puntaje (`courierCandidates` del frontend). */
export const LOAD_WEIGHT = 1.5

export interface CandidateFacts {
  courierId: string
  serviceCommissionPct: string
  /** null = el domiciliario no tiene una posición guardada. */
  distanceKm: number | null
  /** Pedidos activos (PENDING … ON_THE_WAY) que ya tiene asignados. */
  load: number
}

export interface RankedCandidate extends CandidateFacts {
  /** `distancia + 1,5 × carga`; null sin posición. */
  score: number | null
}

/**
 * Ordena los candidatos como `courierCandidates` (RN-13): menor puntaje, luego menor carga y luego
 * menor distancia. El id desempata para que el resultado sea estable.
 *
 * El frontend siempre conoce la posición del domiciliario; aquí `courier.current_latitude` solo
 * existe mientras comparte su ubicación (ADR-25). Quien no tiene posición va después de los que
 * sí la tienen, ordenado por carga: no se le puede medir la distancia (inferencia, ver README).
 */
export function rankCandidates(candidates: readonly CandidateFacts[]): RankedCandidate[] {
  return candidates
    .map((candidate) => ({
      ...candidate,
      score:
        candidate.distanceKm === null ? null : candidate.distanceKm + candidate.load * LOAD_WEIGHT,
    }))
    .sort(
      (a, b) =>
        Number(a.score === null) - Number(b.score === null) ||
        (a.score ?? 0) - (b.score ?? 0) ||
        a.load - b.load ||
        (a.distanceKm ?? 0) - (b.distanceKm ?? 0) ||
        a.courierId.localeCompare(b.courierId),
    )
}
