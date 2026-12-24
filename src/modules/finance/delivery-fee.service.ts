import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, type Repository } from 'typeorm'
import { DeliveryFeeTier } from './entities/delivery-fee-tier.entity.js'
import { deliveryFeeFor, tiersForCity } from './delivery-fee.js'

/** Tarifa de domicilio (RN de `deliveryFeeFor`). La edición de los tramos es de la Fase 8. */
@Injectable()
export class DeliveryFeeService {
  constructor(
    @InjectRepository(DeliveryFeeTier) private readonly tiers: Repository<DeliveryFeeTier>,
  ) {}

  /** Tarifa para una distancia en una ciudad; `null` = fuera de cobertura. */
  async feeFor(cityId: string, km: number): Promise<bigint | null> {
    const rows = await this.tiers.find({ where: [{ cityId }, { cityId: IsNull() }] })
    return deliveryFeeFor(
      km,
      tiersForCity(rows, cityId).map((tier) => ({ maxKm: Number(tier.maxKm), fee: tier.fee })),
    )
  }
}
