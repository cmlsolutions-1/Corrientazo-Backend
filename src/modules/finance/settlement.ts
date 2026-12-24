/**
 * Liquidación de un pedido: comisiones de Corrientazo y descuentos de plataforma. Funciones puras
 * con la fórmula de `settlementFor` y `platformDiscountFor` (lib/corrientazo.ts) y de las columnas
 * generadas y los CHECK de `customer_order`. La comisión se calcula antes del descuento y el
 * descuento sale de ella (D-7): los netos de los proveedores no cambian (ADR-24).
 */
import type { PlatformPromotionKind } from './entities/platform-promotion.entity.js'

const PERCENT_PATTERN = /^(\d{1,3})(?:\.(\d{1,2}))?$/

/** Porcentaje `numeric(5,2)` (texto, p. ej. `'15.00'`) en centésimas de punto: `'15.5'` → 1550. */
export function percentHundredths(percent: string): bigint {
  const match = PERCENT_PATTERN.exec(percent.trim())
  if (!match) throw new TypeError(`Porcentaje inválido: ${percent}`)
  const [, whole, decimals = ''] = match
  const hundredths = BigInt(whole) * 100n + BigInt(decimals.padEnd(2, '0'))
  if (hundredths > 10_000n) throw new TypeError(`Porcentaje mayor que 100: ${percent}`)
  return hundredths
}

/**
 * `round(base * percent / 100)` con aritmética exacta, como PostgreSQL con `numeric` (mitad hacia
 * arriba para montos no negativos). El frontend usa `Math.round` sobre punto flotante: coincide
 * salvo en bordes de .5 que el flotante no representa exactamente; manda la BD, que valida el CHECK.
 */
export function percentOf(base: bigint, percent: string): bigint {
  if (base < 0n) throw new RangeError('El monto no puede ser negativo')
  const scaled = base * percentHundredths(percent)
  return (scaled * 2n + 10_000n) / 20_000n
}

export interface Commissions {
  foodCommission: bigint
  deliveryCommission: bigint
  restaurantNet: bigint
  courierNet: bigint
}

/** `settlementFor` del frontend; mismas fórmulas que las columnas generadas del pedido. */
export function settlementFor(
  foodSubtotal: bigint,
  deliveryFee: bigint,
  foodCommissionPct: string,
  deliveryCommissionPct: string,
): Commissions {
  const foodCommission = percentOf(foodSubtotal, foodCommissionPct)
  const deliveryCommission = percentOf(deliveryFee, deliveryCommissionPct)
  return {
    foodCommission,
    deliveryCommission,
    restaurantNet: foodSubtotal - foodCommission,
    courierNet: deliveryFee - deliveryCommission,
  }
}

/** Lo que el cálculo necesita de una promoción de Corrientazo ya vigente. */
export interface CurrentPlatformPromotion {
  id: string
  name: string
  kind: PlatformPromotionKind
  percent: string
}

export interface AppliedDiscount {
  promotion: CurrentPlatformPromotion | null
  amount: bigint
}

export interface PlatformDiscount {
  food: AppliedDiscount
  delivery: AppliedDiscount
  /** food + delivery. */
  total: bigint
  /** Nombres de las promociones aplicadas (comida primero), como `platformPromotionNames`. */
  names: string[]
}

const NONE: AppliedDiscount = { promotion: null, amount: 0n }

/**
 * La mayor promoción vigente de un tipo cuyo descuento cabe en la comisión (RN-28). Las
 * promociones llegan ya filtradas por vigencia y en orden estable: a igual porcentaje gana la
 * primera (el `sort` del frontend también es estable). Un descuento de 0 no aplica: el CHECK exige
 * promoción ⇔ descuento > 0.
 */
function bestFor(
  promotions: readonly CurrentPlatformPromotion[],
  kind: PlatformPromotionKind,
  base: bigint,
  commission: bigint,
): AppliedDiscount {
  let best: AppliedDiscount = NONE
  for (const promotion of promotions) {
    if (promotion.kind !== kind) continue
    const amount = percentOf(base, promotion.percent)
    if (amount === 0n || amount > commission) continue
    if (
      !best.promotion ||
      percentHundredths(promotion.percent) > percentHundredths(best.promotion.percent)
    ) {
      best = { promotion, amount }
    }
  }
  return best
}

/** `platformDiscountFor` del frontend: máximo una promoción por tipo (comida y domicilio). */
export function platformDiscountFor(
  promotions: readonly CurrentPlatformPromotion[],
  foodSubtotal: bigint,
  deliveryFee: bigint,
  commissions: Pick<Commissions, 'foodCommission' | 'deliveryCommission'>,
): PlatformDiscount {
  const food = bestFor(promotions, 'FOOD', foodSubtotal, commissions.foodCommission)
  const delivery = bestFor(promotions, 'DELIVERY', deliveryFee, commissions.deliveryCommission)
  return {
    food,
    delivery,
    total: food.amount + delivery.amount,
    names: [food, delivery].flatMap((item) => (item.promotion ? [item.promotion.name] : [])),
  }
}

export interface Settlement extends Commissions {
  foodSubtotal: bigint
  deliveryFee: bigint
  foodCommissionPct: string
  deliveryCommissionPct: string
  discount: PlatformDiscount
  /** subtotal + domicilio − descuentos: la columna generada `total_amount`. */
  total: bigint
}

/** Comisiones, descuentos y total de un pedido. */
export function settle(input: {
  foodSubtotal: bigint
  deliveryFee: bigint
  foodCommissionPct: string
  deliveryCommissionPct: string
  promotions: readonly CurrentPlatformPromotion[]
}): Settlement {
  const commissions = settlementFor(
    input.foodSubtotal,
    input.deliveryFee,
    input.foodCommissionPct,
    input.deliveryCommissionPct,
  )
  const discount = platformDiscountFor(
    input.promotions,
    input.foodSubtotal,
    input.deliveryFee,
    commissions,
  )
  return {
    ...commissions,
    foodSubtotal: input.foodSubtotal,
    deliveryFee: input.deliveryFee,
    foodCommissionPct: input.foodCommissionPct,
    deliveryCommissionPct: input.deliveryCommissionPct,
    discount,
    total: input.foodSubtotal + input.deliveryFee - discount.total,
  }
}
