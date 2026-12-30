import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, In, type Repository, type SelectQueryBuilder } from 'typeorm'
import type { Page, PageQueryDto } from '../../common/pagination/page.dto.js'
import {
  detectImageType,
  IMAGE_SIGNATURE_BYTES,
  type ImageSignature,
} from '../../common/storage/image-signature.js'
import { ObjectStorage, StorageUnavailableError } from '../../common/storage/object-storage.js'
import { Product } from '../catalog/entities/product.entity.js'
import { reviewIncludesProduct } from '../catalog/products/product-reviews.sql.js'
import { isUniqueViolation } from '../identity/auth/auth.service.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import type {
  CreateReviewDto,
  OwnReviewDto,
  PhotoUploadDto,
  PhotoUploadRequestDto,
  PublicReviewDto,
} from './dto/review.dto.js'
import { type PhotoContentType, ReviewPhoto } from './entities/review-photo.entity.js'
import { Review } from './entities/review.entity.js'
import { ReviewPresenter, type ReviewWithOrder } from './review.presenter.js'
import {
  checkStoredPhoto,
  expectedContentType,
  newPhotoKey,
  type PhotoProblem,
  reviewBlock,
} from './review-rules.js'
import { ReviewsErrors } from './reviews.errors.js'
import { REVIEW_EVENTS, ReviewCreatedEvent } from './events/review-events.js'

interface VerifiedPhoto {
  key: string
  contentType: PhotoContentType
  sizeBytes: number
}

/**
 * Reseñas del cliente y lecturas públicas. Las fotos se suben directo al almacenamiento con una URL
 * firmada (tipo y tamaño exactos); al crear la reseña se verifica que cada objeto exista, sea del
 * cliente (prefijo propio) y coincida con lo firmado.
 */
@Injectable()
export class ReviewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(ReviewPhoto) private readonly photos: Repository<ReviewPhoto>,
    @InjectRepository(CustomerOrder) private readonly orders: Repository<CustomerOrder>,
    @InjectRepository(Restaurant) private readonly restaurants: Repository<Restaurant>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly storage: ObjectStorage,
    private readonly presenter: ReviewPresenter,
    private readonly events: EventEmitter2,
  ) {}

  // ---- Cliente ----

  async photoUpload(userId: string, dto: PhotoUploadRequestDto): Promise<PhotoUploadDto> {
    const key = newPhotoKey(userId, dto.contentType)
    const upload = await this.storage.presignUpload(key, dto.contentType, dto.sizeBytes)
    return {
      key,
      uploadUrl: upload.url,
      method: upload.method,
      headers: upload.headers,
      expiresAt: upload.expiresAt.toISOString(),
    }
  }

  async create(userId: string, orderId: string, dto: CreateReviewDto): Promise<OwnReviewDto> {
    const order = await this.orders.findOneBy({ id: orderId })
    const block = reviewBlock(order, userId)
    if (block === 'NOT_FOUND') throw ReviewsErrors.orderNotFound()
    if (block === 'NOT_DELIVERED') throw ReviewsErrors.orderNotReviewable()
    // Antes de tocar el almacenamiento; la carrera la resuelve uq_review_order.
    if (await this.reviews.existsBy({ orderId })) throw ReviewsErrors.alreadyReviewed()

    const photos = await this.verifyPhotos(userId, dto.photoKeys ?? [])
    let reviewId = ''
    try {
      await this.dataSource.transaction(async (manager) => {
        const review = await manager.save(
          manager.create(Review, {
            orderId,
            foodRating: dto.foodRating,
            deliveryRating: dto.deliveryRating,
            comment: dto.comment,
            recommendations: dto.recommendations ?? null,
          }),
        )
        reviewId = review.id
        if (photos.length) {
          await manager.insert(
            ReviewPhoto,
            photos.map((photo, index) => ({
              reviewId: review.id,
              sortOrder: index + 1,
              storageKey: photo.key,
              contentType: photo.contentType,
              sizeBytes: photo.sizeBytes,
            })),
          )
        }
      })
    } catch (error) {
      if (isUniqueViolation(error, 'uq_review_order')) throw ReviewsErrors.alreadyReviewed()
      throw error
    }
    // D-26: aviso al restaurante, después del commit.
    this.events.emit(
      REVIEW_EVENTS.created,
      new ReviewCreatedEvent(reviewId, orderId, order!.restaurantId, dto.foodRating),
    )
    return this.presenter.toOwn(await this.findWithOrder(reviewId))
  }

  /** La reseña propia de un pedido (para saber si ya reseñó). */
  async findOwn(userId: string, orderId: string): Promise<OwnReviewDto> {
    const review = await this.reviews.findOne({ where: { orderId }, relations: { order: true } })
    if (!review || review.order?.customerId !== userId) throw ReviewsErrors.reviewNotFound()
    return this.presenter.toOwn(review as ReviewWithOrder)
  }

  // ---- Público ----

  async listForRestaurant(
    restaurantId: string,
    page: PageQueryDto,
  ): Promise<Page<PublicReviewDto>> {
    if (!(await this.restaurants.existsBy({ id: restaurantId }))) {
      throw ReviewsErrors.restaurantNotFound()
    }
    return this.publicPage(
      this.visible().andWhere('o.restaurantId = :restaurantId', { restaurantId }),
      page,
    )
  }

  /** Mismo criterio que la calificación del detalle del producto (oculto = 404, como el detalle). */
  async listForProduct(productId: string, page: PageQueryDto): Promise<Page<PublicReviewDto>> {
    if (!(await this.products.existsBy({ id: productId, active: true }))) {
      throw ReviewsErrors.productNotFound()
    }
    return this.publicPage(
      this.visible().andWhere(reviewIncludesProduct(':productId'), { productId }),
      page,
    )
  }

  private visible(): SelectQueryBuilder<Review> {
    return this.reviews
      .createQueryBuilder('r')
      .innerJoinAndSelect('r.order', 'o')
      .where('r.hidden = false')
  }

  private async publicPage(
    builder: SelectQueryBuilder<Review>,
    page: PageQueryDto,
  ): Promise<Page<PublicReviewDto>> {
    const [rows, total] = await builder
      .orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      // Join muchos-a-uno: offset/limit en SQL es seguro.
      .offset(page.offset)
      .limit(page.limit)
      .getManyAndCount()
    return {
      items: await this.presenter.toPublic(rows as ReviewWithOrder[]),
      total,
      limit: page.limit,
      offset: page.offset,
    }
  }

  // ---- Fotos ----

  private async verifyPhotos(userId: string, keys: readonly string[]): Promise<VerifiedPhoto[]> {
    if (!keys.length) return []
    const problems: PhotoProblem[] = []
    const verified: VerifiedPhoto[] = []
    const used = new Set(
      (
        await this.photos.find({
          select: { storageKey: true },
          where: { storageKey: In([...keys]) },
        })
      ).map((photo) => photo.storageKey),
    )
    for (const [index, key] of keys.entries()) {
      const expected = expectedContentType(key, userId)
      if (!expected) {
        problems.push({ index, reason: 'NOT_OWNED' })
        continue
      }
      if (used.has(key)) {
        problems.push({ index, reason: 'ALREADY_USED' })
        continue
      }
      const stored = await this.stat(key)
      let check = checkStoredPhoto(expected, stored)
      if (check.ok) check = checkStoredPhoto(expected, stored, await this.signature(key))
      if (check.ok)
        verified.push({ key, contentType: check.contentType, sizeBytes: check.sizeBytes })
      else problems.push({ index, reason: check.reason })
    }
    if (problems.length) throw ReviewsErrors.invalidPhotos(problems)
    return verified
  }

  /** Tipo real por los primeros bytes (null = no es JPG, PNG ni WebP, o ya no existe). */
  private async signature(key: string): Promise<ImageSignature | null> {
    try {
      const head = await this.storage.readPrefix(key, IMAGE_SIGNATURE_BYTES)
      return head ? detectImageType(head) : null
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw ReviewsErrors.storageUnavailable()
      throw error
    }
  }

  private async stat(key: string) {
    try {
      return await this.storage.stat(key)
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw ReviewsErrors.storageUnavailable()
      throw error
    }
  }

  private async findWithOrder(id: string): Promise<ReviewWithOrder> {
    return (await this.reviews.findOneOrFail({
      where: { id },
      relations: { order: true },
    })) as ReviewWithOrder
  }
}
