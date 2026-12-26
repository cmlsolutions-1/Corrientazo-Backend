import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In, type Repository } from 'typeorm'
import {
  type RatingRow,
  type RatingSummaryDto,
  toRatingSummary,
} from '../../restaurants/dto/rating.dto.js'
import { reviewIncludesProduct } from './product-reviews.sql.js'
import { DomainException } from '../../../common/errors/domain.exception.js'
import type { Page } from '../../../common/pagination/page.dto.js'
import { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import { CatalogErrors } from '../catalog.errors.js'
import {
  type CreateProductDto,
  type ListProductsQueryDto,
  type OwnProductDto,
  type OwnProductsQueryDto,
  type ProductDetailDto,
  type ProductSummaryDto,
  REQUIRED_ON_CREATE,
  type UpdateProductDto,
} from '../dto/product.dto.js'
import { ProductAllergen } from '../entities/product-allergen.entity.js'
import { ProductIngredient } from '../entities/product-ingredient.entity.js'
import { Product } from '../entities/product.entity.js'
import { Promotion } from '../entities/promotion.entity.js'
import {
  type CatalogProduct,
  toOwnProduct,
  toProductDetail,
  toProductSummary,
} from './product.mapper.js'

/** Quita tildes y pasa a minúsculas, igual que `normalize` del frontend. */
export const normalizeSearch = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

// Equivalente SQL de normalizeSearch sin depender de la extensión `unaccent` (no está en
// schema.sql). Cubre las vocales con tilde, la diéresis, la ñ y la ç del español.
const ACCENTED = 'áàäâãéèëêíìïîóòöôõúùüûñç'
const PLAIN = 'aaaaaeeeeiiiiooooouuuunc'
const normalizedSql = (column: string) => `translate(lower(${column}), '${ACCENTED}', '${PLAIN}')`

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')

const REQUIRED_MESSAGES: Record<(typeof REQUIRED_ON_CREATE)[number], string> = {
  name: 'Ingresa el nombre del producto.',
  mealService: 'Elige el servicio (desayuno, almuerzo o cena).',
  productType: 'Elige el tipo (plato o combo).',
  price: 'Ingresa el precio.',
  stock: 'Ingresa el inventario.',
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Promotion) private readonly promotions: Repository<Promotion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ownership: RestaurantOwnershipService,
    private readonly images: RestaurantImagesService,
  ) {}

  // ---- Catálogo público ----

  /**
   * Productos visibles y no agotados de restaurantes activos en ciudades activas: el filtro del
   * catálogo del frontend (`r.active && p.active && !p.soldOut`). Un producto sin inventario
   * sigue visible (el frontend lo muestra, pero no deja agregarlo).
   */
  async listPublic(query: ListProductsQueryDto, at = new Date()): Promise<Page<ProductSummaryDto>> {
    const builder = this.products
      .createQueryBuilder('p')
      .innerJoinAndSelect('p.restaurant', 'r')
      .innerJoinAndSelect('r.city', 'c')
      .leftJoinAndMapOne('p.linkedPromotion', Promotion, 'promo', 'promo.productId = p.id')
      .where('p.active = true AND p.soldOut = false AND r.active = true AND c.active = true')
      .orderBy('p.name', 'ASC')
      .addOrderBy('p.id', 'ASC')
      // Joins muchos-a-uno (y uno-a-uno con la promoción, por uq_promotion_product): sin filas
      // duplicadas, así que offset/limit en SQL es correcto.
      .offset(query.offset)
      .limit(query.limit)
    if (query.cityId) builder.andWhere('r.cityId = :cityId', { cityId: query.cityId })
    if (query.restaurantId) {
      builder.andWhere('p.restaurantId = :restaurantId', { restaurantId: query.restaurantId })
    }
    if (query.mealService) {
      builder.andWhere('p.mealService = :mealService', { mealService: query.mealService })
    }
    if (query.type) builder.andWhere('p.productType = :type', { type: query.type })
    if (query.q) {
      builder.andWhere(
        `(${normalizedSql('p.name')} LIKE :q ESCAPE '\\'
          OR ${normalizedSql('p.description')} LIKE :q ESCAPE '\\'
          OR ${normalizedSql('r.name')} LIKE :q ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM product_ingredient pi
                     WHERE pi.product_id = p.id AND ${normalizedSql('pi.name')} LIKE :q ESCAPE '\\'))`,
        { q: `%${escapeLike(normalizeSearch(query.q))}%` },
      )
    }
    const [rows, total] = await builder.getManyAndCount()
    return {
      items: await this.images.resolveAll(
        rows.map((row) => toProductSummary(row as CatalogProduct, at)),
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  /**
   * Detalle público. Un producto oculto no existe para el cliente (404); uno agotado o de un
   * restaurante suspendido se muestra con `soldOut` / `restaurant.active` para que el frontend
   * diga "Agotado" o "Restaurante cerrado", como hoy.
   */
  async findPublic(id: string, at = new Date()): Promise<ProductDetailDto> {
    const product = await this.products.findOne({
      where: { id, active: true },
      relations: { restaurant: { city: true } },
    })
    if (!product) throw CatalogErrors.productNotFound()
    const [details] = await this.loadDetails([product.id])
    const promotion = await this.promotions.findOne({ where: { productId: product.id } })
    return this.images.resolveOne(
      toProductDetail(
        { ...(product as CatalogProduct), linkedPromotion: promotion },
        details.ingredients,
        details.allergens,
        await this.ratingOf(product.id),
        at,
      ),
    )
  }

  /** Calificación del producto: reseñas visibles de los pedidos que lo incluyen. */
  private async ratingOf(productId: string): Promise<RatingSummaryDto> {
    const [row] = await this.dataSource.query<RatingRow[]>(
      `SELECT round(avg(r.food_rating), 1) AS food_rating_avg,
              round(avg(r.delivery_rating), 1) AS delivery_rating_avg,
              count(*) AS review_count
       FROM review r
       WHERE NOT r.hidden AND ${reviewIncludesProduct('$1')}`,
      [productId],
    )
    return toRatingSummary(row)
  }

  // ---- Restaurante autenticado ----

  async listOwn(ownerUserId: string, query: OwnProductsQueryDto): Promise<Page<OwnProductDto>> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const [rows, total] = await this.products.findAndCount({
      where: { restaurantId, ...(query.mealService ? { mealService: query.mealService } : {}) },
      order: { name: 'ASC', id: 'ASC' },
      skip: query.offset,
      take: query.limit,
    })
    return {
      items: await this.toOwnProducts(rows),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async findOwn(ownerUserId: string, id: string): Promise<OwnProductDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const product = await this.products.findOne({ where: { id, restaurantId } })
    if (!product) throw CatalogErrors.productNotFound()
    const [own] = await this.toOwnProducts([product])
    return own
  }

  async create(ownerUserId: string, dto: CreateProductDto): Promise<OwnProductDto> {
    const missing = REQUIRED_ON_CREATE.filter((field) => dto[field] === undefined)
    if (missing.length) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Los datos enviados no son válidos.',
        HttpStatus.BAD_REQUEST,
        missing.map((field) => ({ field, messages: [REQUIRED_MESSAGES[field]] })),
      )
    }
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    await this.images.assertUsable(restaurantId, dto.imageUrl)
    const id = await this.dataSource.transaction(async (manager) => {
      const inserted = await manager.insert(Product, {
        restaurantId,
        ...this.scalarChanges(dto),
      })
      const productId = (inserted.identifiers[0] as { id: string }).id
      await this.replaceIngredients(manager, productId, dto.ingredients ?? [])
      await this.replaceAllergens(manager, productId, dto.allergens ?? [])
      return productId
    })
    return this.findOwn(ownerUserId, id)
  }

  /**
   * Edición parcial, también para agotar/reactivar (`soldOut`), ocultar/activar (`active`) y el
   * inventario (`stock`, valor absoluto). Bloquea la fila: dos ediciones simultáneas (o una
   * edición y el descuento del checkout, Fase 5) se aplican una detrás de otra.
   */
  async update(ownerUserId: string, id: string, dto: UpdateProductDto): Promise<OwnProductDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    await this.images.assertUsable(restaurantId, dto.imageUrl)
    await this.dataSource.transaction(async (manager) => {
      const locked = await manager
        .createQueryBuilder(Product, 'p')
        .setLock('pessimistic_write')
        .where('p.id = :id AND p.restaurantId = :restaurantId', { id, restaurantId })
        .getOne()
      if (!locked) throw CatalogErrors.productNotFound()
      const changes = this.scalarChanges(dto)
      if (Object.keys(changes).length) await manager.update(Product, { id }, changes)
      if (dto.ingredients) await this.replaceIngredients(manager, id, dto.ingredients)
      if (dto.allergens) await this.replaceAllergens(manager, id, dto.allergens)
    })
    return this.findOwn(ownerUserId, id)
  }

  // ---- Apoyo ----

  private scalarChanges(dto: UpdateProductDto): Partial<Product> {
    const changes: Partial<Product> = {}
    if (dto.name !== undefined) changes.name = dto.name
    if (dto.description !== undefined) changes.description = dto.description
    if (dto.imageUrl !== undefined) changes.imageUrl = dto.imageUrl
    if (dto.mealService !== undefined) changes.mealService = dto.mealService
    if (dto.productType !== undefined) changes.productType = dto.productType
    if (dto.price !== undefined) changes.price = BigInt(dto.price)
    if (dto.stock !== undefined) changes.stock = dto.stock
    if (dto.prepMinutes !== undefined) changes.prepMinutes = dto.prepMinutes
    if (dto.active !== undefined) changes.active = dto.active
    if (dto.soldOut !== undefined) changes.soldOut = dto.soldOut
    if (dto.allowsScheduling !== undefined) changes.allowsScheduling = dto.allowsScheduling
    return changes
  }

  private async replaceIngredients(manager: EntityManager, productId: string, names: string[]) {
    await manager.delete(ProductIngredient, { productId })
    if (!names.length) return
    await manager.insert(
      ProductIngredient,
      names.map((name, index) => ({ productId, sortOrder: index + 1, name })),
    )
  }

  /**
   * Los alérgenos son un catálogo global por nombre. El frontend los maneja como texto libre y no
   * hay datos de referencia en schema.sql §14, así que un nombre nuevo se agrega al catálogo. Se
   * reutiliza el existente sin distinguir mayúsculas ("huevo" = "Huevo").
   */
  private async replaceAllergens(manager: EntityManager, productId: string, names: string[]) {
    await manager.delete(ProductAllergen, { productId })
    // Se conserva la primera escritura de cada nombre repetido ("Lácteos", "lácteos" → "Lácteos").
    const unique = names.filter(
      (name, index) =>
        names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index,
    )
    if (!unique.length) return
    await manager.query(
      `INSERT INTO allergen (name)
       SELECT n FROM unnest($1::varchar[]) AS n
       WHERE NOT EXISTS (SELECT 1 FROM allergen a WHERE lower(a.name) = lower(n))
       ON CONFLICT (name) DO NOTHING`,
      [unique],
    )
    const rows = await manager.query<Array<{ id: number }>>(
      'SELECT DISTINCT ON (lower(name)) id FROM allergen WHERE lower(name) = ANY($1) ORDER BY lower(name), id',
      [unique.map((name) => name.toLowerCase())],
    )
    await manager.insert(
      ProductAllergen,
      rows.map((row) => ({ productId, allergenId: row.id })),
    )
  }

  private async loadDetails(
    productIds: string[],
  ): Promise<Array<{ productId: string; ingredients: string[]; allergens: string[] }>> {
    if (!productIds.length) return []
    const [ingredients, allergens] = await Promise.all([
      this.dataSource.getRepository(ProductIngredient).find({
        where: { productId: In(productIds) },
        order: { sortOrder: 'ASC' },
      }),
      this.dataSource.getRepository(ProductAllergen).find({
        where: { productId: In(productIds) },
        relations: { allergen: true },
      }),
    ])
    return productIds.map((productId) => ({
      productId,
      ingredients: ingredients.filter((i) => i.productId === productId).map((i) => i.name),
      allergens: allergens
        .filter((a) => a.productId === productId)
        .map((a) => a.allergen?.name ?? '')
        .sort((a, b) => a.localeCompare(b, 'es')),
    }))
  }

  /** Proyección del restaurante, con detalles y promoción en tres consultas (sin N+1). */
  private async toOwnProducts(rows: Product[], at = new Date()): Promise<OwnProductDto[]> {
    const ids = rows.map((row) => row.id)
    const [details, promotions] = await Promise.all([
      this.loadDetails(ids),
      ids.length ? this.promotions.find({ where: { productId: In(ids) } }) : [],
    ])
    return this.images.resolveAll(
      rows.map((row, index) =>
        toOwnProduct(
          row,
          details[index].ingredients,
          details[index].allergens,
          promotions.find((promotion) => promotion.productId === row.id) ?? null,
          at,
        ),
      ),
    )
  }
}
