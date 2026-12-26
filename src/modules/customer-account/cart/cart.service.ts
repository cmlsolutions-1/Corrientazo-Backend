import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In, type Repository } from 'typeorm'
import { CustomMenuOption } from '../../catalog/entities/custom-menu-option.entity.js'
import { Product } from '../../catalog/entities/product.entity.js'
import { Promotion } from '../../catalog/entities/promotion.entity.js'
import { isPromotionCurrent } from '../../catalog/pricing/pricing.js'
import { PricingService } from '../../catalog/pricing/pricing.service.js'
import { RestaurantImagesService } from '../../restaurants/images/restaurant-images.service.js'
import { AvailabilityService } from '../../restaurants/availability/availability.service.js'
import type { MealService } from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { CustomerAccountErrors } from '../customer-account.errors.js'
import type {
  AddCartItemDto,
  CartDto,
  CartItemDto,
  CartRestaurantDto,
  UpdateCartItemDto,
} from '../dto/cart.dto.js'
import { CartItemOption } from '../entities/cart-item-option.entity.js'
import { CartItem, type CartItemType } from '../entities/cart-item.entity.js'
import {
  CUSTOM_MEAL_NAME,
  evaluateLine,
  type LineEvaluation,
  type LineOption,
  type LineRestaurant,
} from './cart-lines.js'

/** Una línea del carrito con su restaurante, su precio vigente y su estado. */
export interface EvaluatedLine {
  item: CartItem
  restaurant: LineRestaurant
  evaluation: LineEvaluation
  dto: CartItemDto
}

/** Campos de AddCartItemDto que usa cada tipo de línea; los demás se rechazan. */
const FIELDS_BY_TYPE: Record<CartItemType, ReadonlyArray<keyof AddCartItemDto>> = {
  PRODUCT: ['productId'],
  PROMOTION: ['promotionId'],
  CUSTOM_MEAL: ['restaurantId', 'mealService', 'optionIds'],
}
const TYPED_FIELDS = [
  'productId',
  'promotionId',
  'restaurantId',
  'mealService',
  'optionIds',
] as const

const SERVICE_LABEL: Record<MealService, string> = {
  BREAKFAST: 'desayuno',
  LUNCH: 'almuerzo',
  DINNER: 'cena',
}

const restaurantRef = (restaurant: Restaurant): CartRestaurantDto => ({
  id: restaurant.id,
  slug: restaurant.slug,
  name: restaurant.name,
  active: restaurant.active,
})

/**
 * Carrito del cliente. El precio siempre lo calcula el servidor (PricingService y opciones del
 * menú al gusto); `unit_price` guarda el visto al agregar y la vista muestra el vigente.
 */
@Injectable()
export class CartService {
  constructor(
    @InjectRepository(CartItem) private readonly items: Repository<CartItem>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pricing: PricingService,
    private readonly availability: AvailabilityService,
    private readonly images: RestaurantImagesService,
  ) {}

  async getCart(userId: string, at = new Date()): Promise<CartDto> {
    return toCartDto(await this.evaluate(userId, at))
  }

  /** Carga las líneas con sus relaciones (una consulta) y calcula precio y estado de cada una. */
  async evaluate(
    userId: string,
    at: Date,
    manager: EntityManager = this.items.manager,
  ): Promise<EvaluatedLine[]> {
    const items = await manager.find(CartItem, {
      where: { cart: { userId } },
      relations: {
        product: { restaurant: { city: true } },
        promotion: { restaurant: { city: true } },
        restaurant: { city: true },
        options: { option: { optionGroup: true } },
      },
      order: { createdAt: 'ASC', id: 'ASC' },
    })
    const prices = await this.pricing.currentPricing(
      items.flatMap((item) => (item.product ? [item.product] : [])),
      at,
    )
    const lines = items.map((item) => {
      const restaurant = (item.product?.restaurant ??
        item.promotion?.restaurant ??
        item.restaurant) as LineRestaurant
      // En el orden del constructor del frontend: por grupo y luego por nombre.
      const options = (item.options ?? [])
        .map((row) => row.option as LineOption)
        .sort(
          (x, y) =>
            x.optionGroup.sortOrder - y.optionGroup.sortOrder || x.name.localeCompare(y.name, 'es'),
        )
      const evaluation = evaluateLine(
        {
          itemType: item.itemType,
          quantity: item.quantity,
          mealService: item.mealService,
          restaurant,
          product: item.product ?? null,
          promotion: item.promotion ?? null,
          options,
          productPrice: item.product ? (prices.get(item.product.id)?.unitPrice ?? null) : null,
          productPromotionId: item.product
            ? (prices.get(item.product.id)?.promotionId ?? null)
            : null,
        },
        at,
      )
      return { item, restaurant, evaluation, dto: toItemDto(item, restaurant, options, evaluation) }
    })
    // Las imágenes subidas al bucket salen como URL firmada (carrito, cotización y checkout).
    await this.images.resolveAll(lines.map((line) => line.dto))
    return lines
  }

  async addItem(userId: string, dto: AddCartItemDto, at = new Date()): Promise<CartDto> {
    this.assertFieldsForType(dto)
    const quantity = dto.quantity ?? 1
    await this.dataSource.transaction(async (manager) => {
      const cartId = await this.lockCart(manager, userId)
      if (dto.type === 'PRODUCT') await this.addProduct(manager, cartId, dto, quantity, at)
      else if (dto.type === 'PROMOTION') await this.addPromotion(manager, cartId, dto, quantity, at)
      else await this.addCustomMeal(manager, cartId, dto, quantity)
    })
    return this.getCart(userId, at)
  }

  async updateItem(userId: string, id: string, dto: UpdateCartItemDto): Promise<CartDto> {
    const item = await this.findOwnItem(userId, id)
    const changes: Partial<CartItem> = {}
    if (dto.quantity !== undefined) changes.quantity = dto.quantity
    if (dto.note !== undefined) changes.note = dto.note
    if (Object.keys(changes).length) await this.items.update({ id: item.id }, changes)
    return this.getCart(userId)
  }

  async removeItem(userId: string, id: string): Promise<void> {
    const item = await this.findOwnItem(userId, id)
    await this.items.delete({ id: item.id })
  }

  // ---- Apoyo ----

  private async findOwnItem(userId: string, id: string): Promise<CartItem> {
    const item = await this.items.findOne({ where: { id, cart: { userId } } })
    if (!item) throw CustomerAccountErrors.cartItemNotFound()
    return item
  }

  /**
   * Crea el carrito si no existe y bloquea su fila: dos "agregar" simultáneos del mismo producto
   * se suman en vez de chocar con `uq_cart_item_product`.
   */
  async lockCart(manager: EntityManager, userId: string): Promise<string> {
    await manager.query('INSERT INTO cart (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [
      userId,
    ])
    const [row] = await manager.query<Array<{ id: string }>>(
      'SELECT id FROM cart WHERE user_id = $1 FOR UPDATE',
      [userId],
    )
    return row.id
  }

  private assertFieldsForType(dto: AddCartItemDto): void {
    const allowed = FIELDS_BY_TYPE[dto.type]
    const details = [
      ...allowed
        .filter((field) => dto[field] === undefined)
        .map((field) => ({ field, messages: [`${field} es obligatorio para ${dto.type}.`] })),
      ...TYPED_FIELDS.filter((field) => !allowed.includes(field) && dto[field] !== undefined).map(
        (field) => ({ field, messages: [`${field} no aplica a ${dto.type}.`] }),
      ),
    ]
    if (details.length) throw CustomerAccountErrors.validation(details)
  }

  /**
   * Producto: las reglas del botón "Agregar" del detalle (client-experience.tsx): visible, de un
   * restaurante abierto, no agotado, con inventario para la cantidad elegida, y disponible ahora
   * o programable (`allowsScheduling` y el servicio activo). El bloqueo definitivo es del checkout.
   */
  private async addProduct(
    manager: EntityManager,
    cartId: string,
    dto: AddCartItemDto,
    quantity: number,
    at: Date,
  ): Promise<void> {
    const product = await manager.findOne(Product, {
      where: { id: dto.productId!, active: true },
      relations: { restaurant: { city: true } },
    })
    if (!product) throw CustomerAccountErrors.productNotFound()
    this.assertOpen(product.restaurant as LineRestaurant)
    if (product.soldOut || product.stock === 0) throw CustomerAccountErrors.soldOut()
    if (quantity > product.stock) throw CustomerAccountErrors.insufficientStock(product.stock)
    const availability = await this.availability.check(
      product.restaurantId,
      [product.mealService],
      at,
    )
    const canSchedule = product.allowsScheduling && availability.reason !== 'SERVICE_INACTIVE'
    if (!availability.ok && !canSchedule) {
      throw CustomerAccountErrors.productNotAvailable(availability.message)
    }

    const unitPrice = await this.pricing.currentUnitPrice(product, at)
    const existing = await manager.findOneBy(CartItem, { cartId, productId: product.id })
    if (existing) {
      // Como el frontend: suma la cantidad y actualiza el precio al vigente.
      await manager.update(
        CartItem,
        { id: existing.id },
        { quantity: existing.quantity + quantity, unitPrice, ...noteChange(dto) },
      )
      return
    }
    await manager.insert(CartItem, {
      cartId,
      itemType: 'PRODUCT',
      productId: product.id,
      quantity,
      unitPrice,
      note: dto.note ?? '',
    })
  }

  /** Promoción independiente vigente (las ligadas se agregan como su producto). */
  private async addPromotion(
    manager: EntityManager,
    cartId: string,
    dto: AddCartItemDto,
    quantity: number,
    at: Date,
  ): Promise<void> {
    const promotion = await manager.findOne(Promotion, {
      where: { id: dto.promotionId! },
      relations: { restaurant: { city: true } },
    })
    if (!promotion) throw CustomerAccountErrors.promotionNotFound()
    if (promotion.productId) throw CustomerAccountErrors.linkedPromotion()
    this.assertOpen(promotion.restaurant as LineRestaurant)
    if (!isPromotionCurrent(promotion, at)) throw CustomerAccountErrors.promotionNotAvailable()

    const existing = await manager.findOneBy(CartItem, { cartId, promotionId: promotion.id })
    if (existing) {
      await manager.update(
        CartItem,
        { id: existing.id },
        {
          quantity: existing.quantity + quantity,
          unitPrice: promotion.promoPrice,
          ...noteChange(dto),
        },
      )
      return
    }
    await manager.insert(CartItem, {
      cartId,
      itemType: 'PROMOTION',
      promotionId: promotion.id,
      quantity,
      unitPrice: promotion.promoPrice,
      note: dto.note ?? '',
    })
  }

  /**
   * Comida al gusto (CustomMealBuilder del frontend): al menos una opción, todas activas, del
   * restaurante y del servicio elegido. El frontend no exige grupos ni mínimos o máximos por
   * grupo. Precio = suma de las opciones. Cada comida es una línea nueva.
   */
  private async addCustomMeal(
    manager: EntityManager,
    cartId: string,
    dto: AddCartItemDto,
    quantity: number,
  ): Promise<void> {
    const restaurant = await manager.findOne(Restaurant, {
      where: { id: dto.restaurantId! },
      relations: { city: true },
    })
    if (!restaurant) throw CustomerAccountErrors.restaurantNotFound()
    this.assertOpen(restaurant as LineRestaurant)

    const mealService = dto.mealService!
    const optionIds = dto.optionIds!
    const options = await manager.find(CustomMenuOption, {
      where: { id: In(optionIds), restaurantId: restaurant.id },
      relations: { optionGroup: true },
    })
    const messages = optionIds.flatMap((id) => {
      const option = options.find((item) => item.id === id)
      if (!option) return [`La opción ${id} no existe en este restaurante.`]
      if (!option.active) return [`"${option.name}" no está disponible.`]
      if (option.optionGroup?.mealService !== mealService) {
        return [`"${option.name}" no es una opción de ${SERVICE_LABEL[mealService]}.`]
      }
      return []
    })
    if (messages.length) {
      throw CustomerAccountErrors.invalidCustomMeal([{ field: 'optionIds', messages }])
    }

    const inserted = await manager.insert(CartItem, {
      cartId,
      itemType: 'CUSTOM_MEAL',
      restaurantId: restaurant.id,
      mealService,
      quantity,
      unitPrice: options.reduce((sum, option) => sum + option.price, 0n),
      note: dto.note ?? '',
    })
    const cartItemId = (inserted.identifiers[0] as { id: string }).id
    await manager.insert(
      CartItemOption,
      optionIds.map((customMenuOptionId) => ({ cartItemId, customMenuOptionId })),
    )
  }

  private assertOpen(restaurant: LineRestaurant): void {
    if (!restaurant.active || !restaurant.city.active) {
      throw CustomerAccountErrors.restaurantClosed(restaurant.name)
    }
  }
}

const noteChange = (dto: AddCartItemDto): Partial<CartItem> =>
  dto.note !== undefined ? { note: dto.note } : {}

function toItemDto(
  item: CartItem,
  restaurant: LineRestaurant,
  options: LineOption[],
  evaluation: LineEvaluation,
): CartItemDto {
  const name =
    item.product?.name ?? item.promotion?.name ?? CUSTOM_MEAL_NAME[evaluation.mealService]
  const imageUrl = item.product?.imageUrl ?? item.promotion?.imageUrl ?? restaurant.imageUrl ?? null
  return {
    id: item.id,
    type: item.itemType,
    name,
    imageUrl,
    mealService: evaluation.mealService,
    restaurant: restaurantRef(restaurant),
    productId: item.productId,
    promotionId: item.promotionId,
    options: options.map((option) => ({
      id: option.id,
      name: option.name,
      group: option.optionGroup.name,
      price: option.price.toString(),
    })),
    quantity: item.quantity,
    note: item.note,
    unitPrice: item.unitPrice.toString(),
    currentUnitPrice: evaluation.currentUnitPrice.toString(),
    lineTotal: (evaluation.currentUnitPrice * BigInt(item.quantity)).toString(),
    priceChanged: evaluation.currentUnitPrice !== item.unitPrice,
    available: evaluation.issue === null,
    issue: evaluation.issue,
  }
}

export function toCartDto(lines: readonly EvaluatedLine[]): CartDto {
  const available = lines.filter((line) => line.evaluation.issue === null)
  return {
    items: lines.map((line) => line.dto),
    itemCount: lines.reduce((sum, line) => sum + line.item.quantity, 0),
    subtotal: available.reduce((sum, line) => sum + BigInt(line.dto.lineTotal), 0n).toString(),
    hasUnavailableItems: available.length !== lines.length,
  }
}
