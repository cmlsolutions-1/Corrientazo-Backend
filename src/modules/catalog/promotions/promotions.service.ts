import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import type { DataSource, EntityManager, Repository } from 'typeorm'
import { DomainException } from '../../../common/errors/domain.exception.js'
import type { Page } from '../../../common/pagination/page.dto.js'
import { bogotaDate } from '../../../common/time/bogota.js'
import type { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import { CatalogErrors } from '../catalog.errors.js'
import { RestaurantRefDto } from '../dto/common.dto.js'
import type {
  CreatePromotionDto,
  CurrentPromotionDto,
  CurrentPromotionsQueryDto,
  OwnPromotionDto,
  UpdatePromotionDto,
} from '../dto/promotion.dto.js'
import type { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { Product } from '../entities/product.entity.js'
import { Promotion } from '../entities/promotion.entity.js'
import { isPromotionCurrent } from '../pricing/pricing.js'
import { findPromotionIssues, type PromotionIssue } from './promotion-rules.js'

/** Campos que solo tienen sentido en una promoción independiente (ck_promotion_kind). */
const STANDALONE_FIELDS = ['description', 'imageUrl', 'mealService', 'originalPrice'] as const

const REQUIRED_MESSAGES = {
  name: 'Ingresa el nombre de la promoción.',
  promoPrice: 'Ingresa el precio promocional.',
  startsOn: 'Ingresa la fecha de inicio.',
  endsOn: 'Ingresa la fecha final.',
  description: 'Ingresa la descripción de la promoción.',
  mealService: 'Elige el servicio (desayuno, almuerzo o cena).',
  originalPrice: 'Ingresa el precio original.',
} as const

const validationError = (details: PromotionIssue[]) =>
  new DomainException(
    'VALIDATION_ERROR',
    'Los datos enviados no son válidos.',
    HttpStatus.BAD_REQUEST,
    details,
  )

const missing = (dto: Record<string, unknown>, fields: Array<keyof typeof REQUIRED_MESSAGES>) =>
  fields
    .filter((field) => dto[field] === undefined || dto[field] === '')
    .map((field) => ({ field, messages: [REQUIRED_MESSAGES[field]] }))

const isUniqueViolation = (error: unknown, constraint: string): boolean => {
  const driverError = (error as { driverError?: { code?: string; constraint?: string } })
    .driverError
  return driverError?.code === '23505' && driverError.constraint === constraint
}

type RestaurantWithCity = Restaurant & { city: NonNullable<Restaurant['city']> }

@Injectable()
export class PromotionsService {
  constructor(
    @InjectRepository(Promotion) private readonly promotions: Repository<Promotion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ownership: RestaurantOwnershipService,
    private readonly images: RestaurantImagesService,
  ) {}

  // ---- Público ----

  /**
   * "Promociones para hoy": activas y vigentes hoy en Bogotá, de restaurantes activos en
   * ciudades activas. Las ligadas, además, solo si su producto está visible, no agotado y con
   * inventario (`isPromotionAvailable` del frontend).
   */
  async listCurrent(
    query: CurrentPromotionsQueryDto,
    at = new Date(),
  ): Promise<Page<CurrentPromotionDto>> {
    const today = bogotaDate(at)
    const builder = this.promotions
      .createQueryBuilder('pr')
      .innerJoinAndSelect('pr.restaurant', 'r')
      .innerJoinAndSelect('r.city', 'c')
      .leftJoinAndSelect('pr.product', 'p')
      .where('pr.active = true AND pr.startsOn <= :today AND pr.endsOn >= :today', { today })
      .andWhere('r.active = true AND c.active = true')
      .andWhere(
        `(pr.productId IS NULL OR
          (p.active = true AND p.soldOut = false AND p.stock > 0 AND p.price > pr.promoPrice))`,
      )
      .orderBy('r.name', 'ASC')
      .addOrderBy('pr.name', 'ASC')
      .addOrderBy('pr.id', 'ASC')
      .offset(query.offset)
      .limit(query.limit)
    if (query.cityId) builder.andWhere('r.cityId = :cityId', { cityId: query.cityId })
    const [rows, total] = await builder.getManyAndCount()
    return {
      items: await this.images.resolveAll(rows.map((row) => this.toCurrent(row))),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  // ---- Restaurante autenticado ----

  async listOwn(ownerUserId: string, query: PageQueryDto): Promise<Page<OwnPromotionDto>> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const [rows, total] = await this.promotions.findAndCount({
      where: { restaurantId },
      order: { startsOn: 'DESC', name: 'ASC', id: 'ASC' },
      skip: query.offset,
      take: query.limit,
    })
    const at = new Date()
    return {
      items: await this.images.resolveAll(rows.map((row) => this.toOwn(row, at))),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async findOwn(ownerUserId: string, id: string): Promise<OwnPromotionDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const promotion = await this.promotions.findOne({ where: { id, restaurantId } })
    if (!promotion) throw CatalogErrors.promotionNotFound()
    return this.images.resolveOne(this.toOwn(promotion, new Date()))
  }

  async create(ownerUserId: string, dto: CreatePromotionDto): Promise<OwnPromotionDto> {
    const base = missing({ ...dto }, ['name', 'promoPrice', 'startsOn', 'endsOn'])
    if (dto.productId) {
      const misplaced = STANDALONE_FIELDS.filter((field) => dto[field] !== undefined).map(
        (field) => ({
          field,
          messages: ['Una promoción ligada a un producto hereda este dato del producto.'],
        }),
      )
      if (base.length || misplaced.length) throw validationError([...base, ...misplaced])
    } else {
      const standalone = missing({ ...dto }, ['description', 'mealService', 'originalPrice'])
      if (base.length || standalone.length) throw validationError([...base, ...standalone])
    }
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    await this.images.assertUsable(restaurantId, dto.imageUrl)

    try {
      const id = await this.dataSource.transaction((manager) =>
        dto.productId
          ? this.createLinked(manager, restaurantId, dto.productId, dto)
          : this.createStandalone(manager, restaurantId, dto),
      )
      return await this.findOwn(ownerUserId, id)
    } catch (error) {
      // Dos creaciones simultáneas para el mismo producto: la segunda choca con el índice único.
      if (isUniqueViolation(error, 'uq_promotion_product')) {
        throw CatalogErrors.promotionAlreadyExists()
      }
      throw error
    }
  }

  async update(ownerUserId: string, id: string, dto: UpdatePromotionDto): Promise<OwnPromotionDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    await this.images.assertUsable(restaurantId, dto.imageUrl)
    await this.dataSource.transaction(async (manager) => {
      const current = await manager
        .createQueryBuilder(Promotion, 'pr')
        .setLock('pessimistic_write')
        .where('pr.id = :id AND pr.restaurantId = :restaurantId', { id, restaurantId })
        .getOne()
      if (!current) throw CatalogErrors.promotionNotFound()

      const merged = {
        name: dto.name ?? current.name,
        promoPrice: dto.promoPrice !== undefined ? BigInt(dto.promoPrice) : current.promoPrice,
        startsOn: dto.startsOn ?? current.startsOn,
        endsOn: dto.endsOn ?? current.endsOn,
      }
      const changes: Partial<Promotion> = { ...merged }
      if (dto.active !== undefined) changes.active = dto.active

      if (current.productId) {
        const misplaced = STANDALONE_FIELDS.filter((field) => dto[field] !== undefined)
        if (misplaced.length) {
          throw validationError(
            misplaced.map((field) => ({
              field,
              messages: ['Una promoción ligada a un producto hereda este dato del producto.'],
            })),
          )
        }
        const product = await manager.findOneByOrFail(Product, { id: current.productId })
        const issues = findPromotionIssues({ ...merged, referencePrice: product.price })
        if (issues.length) throw CatalogErrors.invalidLinkedPromotion(issues)
      } else {
        const description = dto.description ?? current.description ?? ''
        const originalPrice =
          dto.originalPrice !== undefined ? BigInt(dto.originalPrice) : current.originalPrice
        const issues = findPromotionIssues({
          ...merged,
          referencePrice: originalPrice ?? 0n,
        })
        if (!description) {
          issues.push({ field: 'description', messages: [REQUIRED_MESSAGES.description] })
        }
        if (issues.length) throw CatalogErrors.invalidStandalonePromotion(issues)
        Object.assign(changes, { description, originalPrice })
        if (dto.imageUrl !== undefined) changes.imageUrl = dto.imageUrl
        if (dto.mealService !== undefined) changes.mealService = dto.mealService
      }
      await manager.update(Promotion, { id }, changes)
    })
    return this.findOwn(ownerUserId, id)
  }

  // ---- Apoyo ----

  private async createLinked(
    manager: EntityManager,
    restaurantId: string,
    productId: string,
    dto: CreatePromotionDto,
  ): Promise<string> {
    // Bloquea el producto: su precio es la referencia y no debe cambiar a mitad de la validación.
    const product = await manager
      .createQueryBuilder(Product, 'p')
      .setLock('pessimistic_write')
      .where('p.id = :productId AND p.restaurantId = :restaurantId', { productId, restaurantId })
      .getOne()
    if (!product) throw CatalogErrors.productNotFound()
    // El frontend solo deja "Promocionar hoy" productos visibles y no agotados.
    if (!product.active || product.soldOut) throw CatalogErrors.productNotPromotable()
    if (await manager.existsBy(Promotion, { productId })) {
      throw CatalogErrors.promotionAlreadyExists()
    }
    const draft = this.requiredDraft(dto)
    const issues = findPromotionIssues({ ...draft, referencePrice: product.price })
    if (issues.length) throw CatalogErrors.invalidLinkedPromotion(issues)
    const inserted = await manager.insert(Promotion, {
      restaurantId,
      productId,
      ...draft,
      active: dto.active ?? true,
    })
    return (inserted.identifiers[0] as { id: string }).id
  }

  private async createStandalone(
    manager: EntityManager,
    restaurantId: string,
    dto: CreatePromotionDto,
  ): Promise<string> {
    const draft = this.requiredDraft(dto)
    const originalPrice = BigInt(dto.originalPrice!)
    const issues = findPromotionIssues({ ...draft, referencePrice: originalPrice })
    if (issues.length) throw CatalogErrors.invalidStandalonePromotion(issues)
    const inserted = await manager.insert(Promotion, {
      restaurantId,
      productId: null,
      ...draft,
      description: dto.description!,
      imageUrl: dto.imageUrl ?? null,
      mealService: dto.mealService!,
      originalPrice,
      active: dto.active ?? true,
    })
    return (inserted.identifiers[0] as { id: string }).id
  }

  private requiredDraft(dto: CreatePromotionDto) {
    return {
      name: dto.name!,
      promoPrice: BigInt(dto.promoPrice!),
      startsOn: dto.startsOn!,
      endsOn: dto.endsOn!,
    }
  }

  private toOwn(promotion: Promotion, at: Date): OwnPromotionDto {
    return {
      id: promotion.id,
      kind: promotion.productId ? 'PRODUCT' : 'STANDALONE',
      productId: promotion.productId,
      name: promotion.name,
      description: promotion.description,
      imageUrl: promotion.imageUrl,
      mealService: promotion.mealService,
      originalPrice: promotion.originalPrice?.toString() ?? null,
      promoPrice: promotion.promoPrice.toString(),
      startsOn: promotion.startsOn,
      endsOn: promotion.endsOn,
      active: promotion.active,
      current: isPromotionCurrent(promotion, at),
    }
  }

  private toCurrent(promotion: Promotion): CurrentPromotionDto {
    const product = promotion.product
    return {
      id: promotion.id,
      kind: product ? 'PRODUCT' : 'STANDALONE',
      productId: promotion.productId,
      name: promotion.name,
      description: product ? product.description : (promotion.description ?? ''),
      imageUrl: product ? product.imageUrl : promotion.imageUrl,
      mealService: product ? product.mealService : promotion.mealService!,
      originalPrice: (product ? product.price : promotion.originalPrice!).toString(),
      promoPrice: promotion.promoPrice.toString(),
      startsOn: promotion.startsOn,
      endsOn: promotion.endsOn,
      restaurant: RestaurantRefDto.from(promotion.restaurant as RestaurantWithCity),
    }
  }
}
