/** Estado final de una promoción tras aplicar una creación o edición. */
export interface PromotionDraft {
  name: string
  promoPrice: bigint
  startsOn: string
  endsOn: string
  /** Precio contra el que se compara: el del producto (ligada) o `originalPrice` (independiente). */
  referencePrice: bigint
}

export type PromotionIssue = { field: string; messages: string[] }

/**
 * RN-24 y las validaciones de `ProductPromotionEditor` / `PromotionEditor` del frontend: nombre,
 * precio promocional > 0 y menor que el de referencia, y fin ≥ inicio. Los formatos ya los validó
 * el DTO; aquí se validan las relaciones entre campos (también contra los valores guardados).
 */
export function findPromotionIssues(draft: PromotionDraft): PromotionIssue[] {
  const issues: PromotionIssue[] = []
  if (!draft.name.trim()) {
    issues.push({ field: 'name', messages: ['Ingresa el nombre de la promoción.'] })
  }
  if (draft.promoPrice >= draft.referencePrice) {
    issues.push({
      field: 'promoPrice',
      messages: ['El precio promocional debe ser menor que el precio original.'],
    })
  }
  if (draft.endsOn < draft.startsOn) {
    issues.push({
      field: 'endsOn',
      messages: ['La fecha final no puede ser anterior a la inicial.'],
    })
  }
  return issues
}
