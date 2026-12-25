import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, LessThanOrEqual, MoreThanOrEqual, type Repository } from 'typeorm'
import { bogotaDate } from '../../common/time/bogota.js'
import { CommissionRule } from './entities/commission-rule.entity.js'
import { PlatformPromotion } from './entities/platform-promotion.entity.js'
import type { CurrentPlatformPromotion } from './settlement.js'

/**
 * Liquidación de un pedido con los datos vigentes: la usan la cotización del carrito y el checkout,
 * para que el total cotizado sea el total del pedido.
 */
@Injectable()
export class SettlementService {
  constructor(
    @InjectRepository(CommissionRule) private readonly rules: Repository<CommissionRule>,
    @InjectRepository(PlatformPromotion)
    private readonly promotions: Repository<PlatformPromotion>,
  ) {}

  /**
   * Comisiones por defecto en la ciudad: la regla de la ciudad más reciente en vigor o, si no
   * tiene, la general (`v_current_commission_rule`). Se copian al crear un proveedor (ADR-14).
   */
  async defaultCommission(
    cityId: string,
    at: Date,
  ): Promise<{ foodCommissionPct: string; deliveryCommissionPct: string }> {
    const [cityRule, globalRule] = await Promise.all(
      [cityId, null].map((id) =>
        this.rules.findOne({
          where: { cityId: id === null ? IsNull() : id, effectiveFrom: LessThanOrEqual(at) },
          order: { effectiveFrom: 'DESC' },
        }),
      ),
    )
    const rule = cityRule ?? globalRule
    // Sin regla no hay comisión que copiar: es un error de configuración, no del cliente.
    if (!rule) throw new Error('No hay una regla de comisiones vigente (commission_rule)')
    return {
      foodCommissionPct: rule.foodCommissionPct,
      deliveryCommissionPct: rule.deliveryCommissionPct,
    }
  }

  /**
   * Comisión de domicilio por defecto en la ciudad. Es la que usa el frontend sin domiciliario
   * (`courier.serviceCommissionPct ?? config.deliveryCommissionPct`); la Fase 6 la reemplaza por
   * la del domiciliario asignado.
   */
  async defaultDeliveryCommissionPct(cityId: string, at: Date): Promise<string> {
    return (await this.defaultCommission(cityId, at)).deliveryCommissionPct
  }

  /**
   * Promociones de Corrientazo vigentes en la fecha de Bogotá de `at` (D-10: la fecha de la
   * compra, también en pedidos programados). Orden estable para los empates.
   */
  async currentPromotions(at: Date): Promise<CurrentPlatformPromotion[]> {
    const today = bogotaDate(at)
    const rows = await this.promotions.find({
      where: { active: true, startsOn: LessThanOrEqual(today), endsOn: MoreThanOrEqual(today) },
      order: { createdAt: 'ASC', id: 'ASC' },
    })
    return rows.map(({ id, name, kind, percent }) => ({ id, name, kind, percent }))
  }
}
