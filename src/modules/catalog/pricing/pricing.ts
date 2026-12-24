import { bogotaDate } from '../../../common/time/bogota.js'

/** Lo que la regla necesita de una promoción; sin dependencias de Nest ni de TypeORM. */
export interface PromotionWindow {
  active: boolean
  /** `YYYY-MM-DD`. */
  startsOn: string
  endsOn: string
}

/**
 * Promoción vigente: activa (no pausada) y con `startsOn <= hoy <= endsOn`, inclusiva en ambos
 * extremos como `isPromotionCurrent` del frontend. Diferencia deliberada: "hoy" es la fecha de
 * Bogotá; el frontend usa `toISOString()` (UTC) y entre las 19:00 y las 23:59 de Bogotá toma el
 * día siguiente.
 */
export function isPromotionCurrent(promotion: PromotionWindow, at: Date): boolean {
  const today = bogotaDate(at)
  return promotion.active && promotion.startsOn <= today && promotion.endsOn >= today
}

/**
 * Precio unitario de un producto en un momento: el de su promoción ligada si está vigente; si no,
 * el precio base (`currentUnitPrice` del frontend). Si el producto bajó de precio por debajo del
 * de la promoción, se cobra el precio base: una promoción nunca puede encarecer (RN-24 exige
 * promo < original).
 */
export function unitPriceFor(
  product: { price: bigint },
  promotion: (PromotionWindow & { promoPrice: bigint }) | null | undefined,
  at: Date,
): bigint {
  return pricingFor(product, promotion, at).unitPrice
}

/** Precio unitario y la promoción ligada que lo fijó (`null` = precio base). */
export function pricingFor<P extends PromotionWindow & { promoPrice: bigint; id?: string }>(
  product: { price: bigint },
  promotion: P | null | undefined,
  at: Date,
): { unitPrice: bigint; promotion: P | null } {
  if (promotion && isPromotionCurrent(promotion, at) && promotion.promoPrice < product.price) {
    return { unitPrice: promotion.promoPrice, promotion }
  }
  return { unitPrice: product.price, promotion: null }
}
