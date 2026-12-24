import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, type Repository } from 'typeorm'
import type { Product } from '../entities/product.entity.js'
import { Promotion } from '../entities/promotion.entity.js'
import { pricingFor, unitPriceFor } from './pricing.js'

type PricedProduct = Pick<Product, 'id' | 'price'>

/** Precio vigente de los productos. Lo usan el carrito (Fase 4) y el checkout (Fase 5). */
@Injectable()
export class PricingService {
  constructor(@InjectRepository(Promotion) private readonly promotions: Repository<Promotion>) {}

  async currentUnitPrice(product: PricedProduct, at: Date): Promise<bigint> {
    const promotion = await this.promotions.findOne({ where: { productId: product.id } })
    return unitPriceFor(product, promotion, at)
  }

  /** Igual que `currentUnitPrice`, para varios productos con una sola consulta. */
  async currentUnitPrices(
    products: readonly PricedProduct[],
    at: Date,
  ): Promise<Map<string, bigint>> {
    const pricing = await this.currentPricing(products, at)
    return new Map([...pricing].map(([id, item]) => [id, item.unitPrice]))
  }

  /**
   * Precio vigente y la promoción ligada aplicada (`order_item.promotion_id`), para varios
   * productos con una sola consulta.
   */
  async currentPricing(
    products: readonly PricedProduct[],
    at: Date,
  ): Promise<Map<string, { unitPrice: bigint; promotionId: string | null }>> {
    const ids = [...new Set(products.map((product) => product.id))]
    const promotions = ids.length
      ? await this.promotions.find({ where: { productId: In(ids) } })
      : []
    return new Map(
      products.map((product) => {
        const { unitPrice, promotion } = pricingFor(
          product,
          promotions.find((item) => item.productId === product.id) ?? null,
          at,
        )
        return [product.id, { unitPrice, promotionId: promotion?.id ?? null }]
      }),
    )
  }
}
