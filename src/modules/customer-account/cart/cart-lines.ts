import type { CustomMenuOption } from '../../catalog/entities/custom-menu-option.entity.js'
import type { MenuOptionGroup } from '../../catalog/entities/menu-option-group.entity.js'
import type { Product } from '../../catalog/entities/product.entity.js'
import type { Promotion } from '../../catalog/entities/promotion.entity.js'
import { isPromotionCurrent } from '../../catalog/pricing/pricing.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import type { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import type { City } from '../../territory/entities/city.entity.js'
import type { CartItemType } from '../entities/cart-item.entity.js'

/**
 * Por qué una línea ya no se puede comprar. Las líneas no desaparecen en silencio: se muestran
 * marcadas y la cotización bloquea el checkout.
 */
export type LineIssueCode =
  | 'RESTAURANT_CLOSED'
  | 'PRODUCT_HIDDEN'
  | 'PRODUCT_SOLD_OUT'
  | 'INSUFFICIENT_STOCK'
  | 'PROMOTION_UNAVAILABLE'
  | 'OPTION_UNAVAILABLE'

export interface LineIssue {
  code: LineIssueCode
  message: string
}

export type LineRestaurant = Restaurant & { city: City }
export type LineOption = CustomMenuOption & { optionGroup: MenuOptionGroup }

/** Lo que la evaluación necesita de una línea ya cargada con sus relaciones. */
export interface LoadedLine {
  itemType: CartItemType
  quantity: number
  /** Solo CUSTOM_MEAL. */
  mealService: MealService | null
  restaurant: LineRestaurant
  product: Product | null
  promotion: Promotion | null
  options: LineOption[]
  /** Precio vigente del producto (con su promoción ligada), calculado por PricingService. */
  productPrice: bigint | null
  /** Promoción ligada que fijó `productPrice`, si la hubo. */
  productPromotionId?: string | null
}

export interface LineEvaluation {
  mealService: MealService
  currentUnitPrice: bigint
  /** Promoción aplicada (`order_item.promotion_id`): la ligada vigente o la independiente. */
  appliedPromotionId: string | null
  issue: LineIssue | null
}

const issue = (code: LineIssueCode, message: string): LineIssue => ({ code, message })

/** Precio vigente y estado de una línea del carrito. Precio siempre del servidor. */
export function evaluateLine(line: LoadedLine, at: Date): LineEvaluation {
  const closed = !line.restaurant.active || !line.restaurant.city.active
  const closedIssue = issue(
    'RESTAURANT_CLOSED',
    `${line.restaurant.name} está cerrado y no recibe pedidos en este momento.`,
  )

  if (line.itemType === 'PRODUCT') {
    const product = line.product!
    return {
      mealService: product.mealService,
      currentUnitPrice: line.productPrice ?? product.price,
      appliedPromotionId: line.productPromotionId ?? null,
      issue: closed
        ? closedIssue
        : !product.active
          ? issue('PRODUCT_HIDDEN', 'Este producto ya no está disponible.')
          : product.soldOut
            ? issue('PRODUCT_SOLD_OUT', 'Este producto está agotado.')
            : line.quantity > product.stock
              ? issue(
                  'INSUFFICIENT_STOCK',
                  product.stock
                    ? `Solo hay ${product.stock} unidades disponibles.`
                    : 'No hay inventario de este producto.',
                )
              : null,
    }
  }

  if (line.itemType === 'PROMOTION') {
    const promotion = line.promotion!
    return {
      mealService: promotion.mealService!,
      currentUnitPrice: promotion.promoPrice,
      appliedPromotionId: promotion.id,
      issue: closed
        ? closedIssue
        : !isPromotionCurrent(promotion, at)
          ? issue('PROMOTION_UNAVAILABLE', 'Esta promoción ya no está vigente.')
          : null,
    }
  }

  const mealService = line.mealService!
  const valid =
    line.options.length > 0 &&
    line.options.every(
      (option) =>
        option.active &&
        option.restaurantId === line.restaurant.id &&
        option.optionGroup.mealService === mealService,
    )
  return {
    mealService,
    currentUnitPrice: line.options.reduce((sum, option) => sum + option.price, 0n),
    appliedPromotionId: null,
    issue: closed
      ? closedIssue
      : valid
        ? null
        : issue(
            'OPTION_UNAVAILABLE',
            'Una o más opciones de tu comida al gusto ya no están disponibles.',
          ),
  }
}

/** Nombre de una comida al gusto, como el frontend (`${service.slice(0, -1)} al gusto`). */
export const CUSTOM_MEAL_NAME: Record<MealService, string> = {
  BREAKFAST: 'Desayuno al gusto',
  LUNCH: 'Almuerzo al gusto',
  DINNER: 'Cena al gusto',
}
