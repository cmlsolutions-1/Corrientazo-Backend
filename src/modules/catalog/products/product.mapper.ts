import type { RatingSummaryDto } from '../../restaurants/dto/rating.dto.js'
import type { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { RestaurantRefDto } from '../dto/common.dto.js'
import type {
  OwnProductDto,
  ProductDetailDto,
  ProductPromotionDto,
  ProductSummaryDto,
} from '../dto/product.dto.js'
import type { Product } from '../entities/product.entity.js'
import type { Promotion } from '../entities/promotion.entity.js'
import { isPromotionCurrent, unitPriceFor } from '../pricing/pricing.js'

export type CatalogProduct = Product & {
  restaurant: Restaurant & { city: NonNullable<Restaurant['city']> }
  linkedPromotion?: Promotion | null
}

const promotionDto = (promotion: Promotion): ProductPromotionDto => ({
  id: promotion.id,
  name: promotion.name,
  promoPrice: promotion.promoPrice.toString(),
  startsOn: promotion.startsOn,
  endsOn: promotion.endsOn,
})

export function toProductSummary(product: CatalogProduct, at: Date): ProductSummaryDto {
  const promotion = product.linkedPromotion ?? null
  const currentPrice = unitPriceFor(product, promotion, at)
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    mealService: product.mealService,
    productType: product.productType,
    price: product.price.toString(),
    currentPrice: currentPrice.toString(),
    // Solo se muestra la promoción si es la que fija el precio de hoy.
    promotion: promotion && currentPrice !== product.price ? promotionDto(promotion) : null,
    stock: product.stock,
    prepMinutes: product.prepMinutes,
    allowsScheduling: product.allowsScheduling,
    restaurant: RestaurantRefDto.from(product.restaurant),
  }
}

export function toProductDetail(
  product: CatalogProduct,
  ingredients: string[],
  allergens: string[],
  rating: RatingSummaryDto,
  at: Date,
): ProductDetailDto {
  return {
    ...toProductSummary(product, at),
    soldOut: product.soldOut,
    ingredients,
    allergens,
    rating,
  }
}

export function toOwnProduct(
  product: Product,
  ingredients: string[],
  allergens: string[],
  promotion: Promotion | null,
  at: Date,
): OwnProductDto {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    mealService: product.mealService,
    productType: product.productType,
    price: product.price.toString(),
    stock: product.stock,
    prepMinutes: product.prepMinutes,
    active: product.active,
    soldOut: product.soldOut,
    allowsScheduling: product.allowsScheduling,
    ingredients,
    allergens,
    promotion: promotion
      ? {
          ...promotionDto(promotion),
          active: promotion.active,
          current: isPromotionCurrent(promotion, at),
        }
      : null,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  }
}
