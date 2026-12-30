/** Tipo de vivienda del destino (respuestas de negocio, punto 11): opcional. */
export const HOUSING_TYPES = ['HOUSE', 'APARTMENT', 'COMPLEX', 'OFFICE'] as const
export type HousingType = (typeof HOUSING_TYPES)[number]

export const HOUSING_TYPE_LABEL: Record<HousingType, string> = {
  HOUSE: 'Casa',
  APARTMENT: 'Apartamento',
  COMPLEX: 'Conjunto',
  OFFICE: 'Oficina',
}

/** Detalle de vivienda que tienen la dirección guardada y su copia en la entrega. */
export interface HousingDetails {
  housingType: HousingType | null
  complexName: string | null
  tower: string | null
  apartment: string | null
  gateInstructions: string | null
}

export const HOUSING_CHECK = `housing_type IS NULL OR housing_type IN (${HOUSING_TYPES.map((t) => `'${t}'`).join(', ')})`

export const housingOf = (source: HousingDetails): HousingDetails => ({
  housingType: source.housingType,
  complexName: source.complexName,
  tower: source.tower,
  apartment: source.apartment,
  gateInstructions: source.gateInstructions,
})
