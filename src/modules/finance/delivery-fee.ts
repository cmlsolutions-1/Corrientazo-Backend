export interface FeeTier {
  maxKm: number
  fee: bigint
}

/**
 * Tarifa de domicilio por tramos, igual que `deliveryFeeFor` del frontend: el primer tramo (de
 * menor a mayor distancia máxima) que cubre la distancia, con el límite incluido. Si ninguno la
 * cubre, la dirección está fuera de cobertura (`null`).
 */
export function deliveryFeeFor(km: number, tiers: readonly FeeTier[]): bigint | null {
  const tier = [...tiers].sort((a, b) => a.maxKm - b.maxKm).find((item) => km <= item.maxKm)
  return tier ? tier.fee : null
}

/**
 * Tramos aplicables a una ciudad (schema.sql §6): si la ciudad tiene tramos propios, solo esos;
 * si no, la tabla global (`city_id` NULL).
 */
export function tiersForCity<T extends { cityId: string | null }>(
  tiers: readonly T[],
  cityId: string,
): T[] {
  const own = tiers.filter((tier) => tier.cityId === cityId)
  return own.length ? own : tiers.filter((tier) => tier.cityId === null)
}
