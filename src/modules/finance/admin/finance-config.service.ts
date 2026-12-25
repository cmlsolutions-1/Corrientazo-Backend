import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, IsNull, type Repository } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { isUniqueViolation } from '../../identity/auth/auth.service.js'
import { City } from '../../territory/entities/city.entity.js'
import type {
  CommissionRuleDto,
  CommissionRulesQueryDto,
  CreateCommissionRuleDto,
  CreateDeliveryFeeTierDto,
  DeliveryFeeTierDto,
  DeliveryFeeTiersQueryDto,
  UpdateDeliveryFeeTierDto,
} from '../dto/finance-config.dto.js'
import { CommissionRule } from '../entities/commission-rule.entity.js'
import { DeliveryFeeTier } from '../entities/delivery-fee-tier.entity.js'
import { FinanceErrors } from '../finance.errors.js'

const pct = (value: number) => value.toFixed(2)

/** Reglas vigentes de cada alcance (general y cada ciudad): la más reciente ya en vigor. */
const CURRENT_RULE_IDS = `SELECT DISTINCT ON (city_id) id FROM commission_rule
  WHERE effective_from <= now() ORDER BY city_id, effective_from DESC`

/**
 * Configuración del superadministrador (`ConfigPanel`): comisiones por defecto y tramos de la
 * tarifa de domicilio. Los cambios aplican a pedidos y proveedores nuevos; lo existente conserva
 * sus copias (ADR-14).
 */
@Injectable()
export class FinanceConfigService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(CommissionRule) private readonly rules: Repository<CommissionRule>,
    @InjectRepository(DeliveryFeeTier) private readonly tiers: Repository<DeliveryFeeTier>,
    @InjectRepository(City) private readonly cities: Repository<City>,
  ) {}

  // ---- Comisiones por defecto (solo inserción) ----

  async listRules(query: CommissionRulesQueryDto): Promise<Page<CommissionRuleDto>> {
    const qb = this.rules
      .createQueryBuilder('r')
      .addSelect(`r.id IN (${CURRENT_RULE_IDS})`, 'r_current')
      .orderBy('r.effective_from', 'DESC')
      .addOrderBy('r.id', 'ASC')
      .limit(query.limit)
      .offset(query.offset)
    if (query.cityId) qb.where('r.city_id = :cityId', { cityId: query.cityId })
    const [{ entities, raw }, total] = await Promise.all([
      qb.getRawAndEntities<{ r_current: boolean; r_id: string }>(),
      qb.getCount(),
    ])
    const current = new Map(raw.map((row) => [row.r_id, row.r_current]))
    return {
      items: entities.map((rule) => this.toRuleDto(rule, current.get(rule.id) ?? false)),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  /** Una regla nueva sustituye a la vigente de su alcance desde ya; no se edita ninguna. */
  async createRule(dto: CreateCommissionRuleDto, actorUserId: string): Promise<CommissionRuleDto> {
    const cityId = dto.cityId ?? null
    if (cityId) await this.assertCity(cityId)
    try {
      const { identifiers } = await this.rules.insert({
        cityId,
        foodCommissionPct: pct(dto.foodCommissionPct),
        deliveryCommissionPct: pct(dto.deliveryCommissionPct),
        createdByUserId: actorUserId,
      })
      const rule = await this.rules.findOneByOrFail({ id: identifiers[0].id as string })
      return this.toRuleDto(rule, true)
    } catch (error) {
      if (isUniqueViolation(error, 'uq_commission_rule'))
        throw FinanceErrors.commissionRuleDuplicate()
      throw error
    }
  }

  private toRuleDto(rule: CommissionRule, current: boolean): CommissionRuleDto {
    return {
      id: rule.id,
      cityId: rule.cityId,
      foodCommissionPct: rule.foodCommissionPct,
      deliveryCommissionPct: rule.deliveryCommissionPct,
      effectiveFrom: rule.effectiveFrom.toISOString(),
      current,
    }
  }

  // ---- Tramos de la tarifa de domicilio ----

  async listTiers(query: DeliveryFeeTiersQueryDto): Promise<Page<DeliveryFeeTierDto>> {
    const [items, total] = await this.tiers.findAndCount({
      where: { cityId: query.cityId ?? IsNull() },
      order: { maxKm: 'ASC' },
      take: query.limit,
      skip: query.offset,
    })
    return { items: items.map(toTierDto), total, limit: query.limit, offset: query.offset }
  }

  async createTier(dto: CreateDeliveryFeeTierDto): Promise<DeliveryFeeTierDto> {
    const cityId = dto.cityId ?? null
    if (cityId) await this.assertCity(cityId)
    const id = await this.saveTier(async () => {
      const { identifiers } = await this.tiers.insert({
        cityId,
        maxKm: dto.maxKm.toFixed(2),
        fee: BigInt(dto.fee),
      })
      return identifiers[0].id as string
    })
    return toTierDto(await this.tiers.findOneByOrFail({ id }))
  }

  async updateTier(id: string, dto: UpdateDeliveryFeeTierDto): Promise<DeliveryFeeTierDto> {
    if (!(await this.tiers.existsBy({ id }))) throw FinanceErrors.feeTierNotFound()
    const changes: Partial<DeliveryFeeTier> = {}
    if (dto.maxKm !== undefined) changes.maxKm = dto.maxKm.toFixed(2)
    if (dto.fee !== undefined) changes.fee = BigInt(dto.fee)
    if (Object.keys(changes).length) {
      await this.saveTier(async () => {
        await this.tiers.update({ id }, changes)
        return id
      })
    }
    return toTierDto(await this.tiers.findOneByOrFail({ id }))
  }

  /**
   * Borra un tramo (no lo referencia ningún pedido: la tarifa se copia). La tabla general no puede
   * quedar vacía, como exige el frontend; los tramos de su alcance se bloquean para que dos
   * borrados simultáneos no la vacíen.
   */
  async deleteTier(id: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const tier = await manager.findOne(DeliveryFeeTier, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      })
      if (!tier) throw FinanceErrors.feeTierNotFound()
      if (tier.cityId === null) {
        const general = await manager.find(DeliveryFeeTier, {
          where: { cityId: IsNull() },
          lock: { mode: 'pessimistic_write' },
        })
        if (general.length <= 1) throw FinanceErrors.lastFeeTier()
      }
      await manager.delete(DeliveryFeeTier, { id })
    })
  }

  private async saveTier(write: () => Promise<string>): Promise<string> {
    try {
      return await write()
    } catch (error) {
      if (isUniqueViolation(error, 'uq_delivery_fee_tier')) throw FinanceErrors.feeTierDuplicate()
      throw error
    }
  }

  private async assertCity(cityId: string): Promise<void> {
    if (!(await this.cities.existsBy({ id: cityId }))) throw FinanceErrors.cityNotFound()
  }
}

function toTierDto(tier: DeliveryFeeTier): DeliveryFeeTierDto {
  return { id: tier.id, cityId: tier.cityId, maxKm: tier.maxKm, fee: tier.fee.toString() }
}
