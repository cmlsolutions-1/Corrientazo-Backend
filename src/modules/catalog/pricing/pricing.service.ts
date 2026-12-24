import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import type { Product } from '../entities/product.entity.js'
import { Promotion } from '../entities/promotion.entity.js'
import { unitPriceFor } from './pricing.js'

/** Precio vigente de un producto. Lo usarán el carrito (Fase 4) y el checkout (Fase 5). */
@Injectable()
export class PricingService {
  constructor(@InjectRepository(Promotion) private readonly promotions: Repository<Promotion>) {}

  async currentUnitPrice(product: Pick<Product, 'id' | 'price'>, at: Date): Promise<bigint> {
    const promotion = await this.promotions.findOne({ where: { productId: product.id } })
    return unitPriceFor(product, promotion, at)
  }
}
