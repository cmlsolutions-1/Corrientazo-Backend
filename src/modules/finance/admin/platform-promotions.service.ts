import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import type { Page, PageQueryDto } from '../../../common/pagination/page.dto.js'
import { bogotaDate } from '../../../common/time/bogota.js'
import type {
  CreatePlatformPromotionDto,
  PlatformPromotionDto,
  UpdatePlatformPromotionDto,
} from '../dto/finance-config.dto.js'
import { PlatformPromotion } from '../entities/platform-promotion.entity.js'
import { FinanceErrors } from '../finance.errors.js'

/**
 * Promociones de Corrientazo (`PlatformPromotionsPanel`): crear, editar, pausar o activar. Cuál se
 * aplica a un pedido lo decide `platformDiscountFor` (settlement.ts) al comprar; editar una
 * promoción no cambia los pedidos que ya la usaron (guardan su descuento).
 */
@Injectable()
export class PlatformPromotionsService {
  constructor(
    @InjectRepository(PlatformPromotion)
    private readonly promotions: Repository<PlatformPromotion>,
  ) {}

  async list(page: PageQueryDto, now = new Date()): Promise<Page<PlatformPromotionDto>> {
    const [items, total] = await this.promotions.findAndCount({
      order: { startsOn: 'DESC', createdAt: 'DESC', id: 'ASC' },
      take: page.limit,
      skip: page.offset,
    })
    const today = bogotaDate(now)
    return {
      items: items.map((item) => toDto(item, today)),
      total,
      limit: page.limit,
      offset: page.offset,
    }
  }

  async create(
    dto: CreatePlatformPromotionDto,
    actorUserId: string,
  ): Promise<PlatformPromotionDto> {
    if (dto.startsOn > dto.endsOn) throw FinanceErrors.invalidPromotionDates()
    const { identifiers } = await this.promotions.insert({
      name: dto.name,
      kind: dto.kind,
      percent: dto.percent.toFixed(2),
      active: dto.active ?? true,
      startsOn: dto.startsOn,
      endsOn: dto.endsOn,
      createdByUserId: actorUserId,
    })
    return this.find(identifiers[0].id as string)
  }

  async update(id: string, dto: UpdatePlatformPromotionDto): Promise<PlatformPromotionDto> {
    const current = await this.promotions.findOneBy({ id })
    if (!current) throw FinanceErrors.promotionNotFound()
    const startsOn = dto.startsOn ?? current.startsOn
    const endsOn = dto.endsOn ?? current.endsOn
    if (startsOn > endsOn) throw FinanceErrors.invalidPromotionDates()
    const changes: Partial<PlatformPromotion> = {}
    if (dto.name !== undefined) changes.name = dto.name
    if (dto.kind !== undefined) changes.kind = dto.kind
    if (dto.percent !== undefined) changes.percent = dto.percent.toFixed(2)
    if (dto.startsOn !== undefined) changes.startsOn = dto.startsOn
    if (dto.endsOn !== undefined) changes.endsOn = dto.endsOn
    if (dto.active !== undefined) changes.active = dto.active
    if (Object.keys(changes).length) await this.promotions.update({ id }, changes)
    return this.find(id)
  }

  private async find(id: string): Promise<PlatformPromotionDto> {
    const promotion = await this.promotions.findOneBy({ id })
    if (!promotion) throw FinanceErrors.promotionNotFound()
    return toDto(promotion, bogotaDate(new Date()))
  }
}

function toDto(promotion: PlatformPromotion, today: string): PlatformPromotionDto {
  return {
    id: promotion.id,
    name: promotion.name,
    kind: promotion.kind,
    percent: promotion.percent,
    active: promotion.active,
    startsOn: promotion.startsOn,
    endsOn: promotion.endsOn,
    current: promotion.active && promotion.startsOn <= today && today <= promotion.endsOn,
    createdAt: promotion.createdAt.toISOString(),
  }
}
