import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, type Repository } from 'typeorm'
import { ObjectStorage } from '../../common/storage/object-storage.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
import type {
  AdminReviewDto,
  OwnReviewDto,
  PublicReviewDto,
  RestaurantReviewDto,
} from './dto/review.dto.js'
import { ReviewPhoto } from './entities/review-photo.entity.js'
import type { Review } from './entities/review.entity.js'
import { publicReviewerName } from './review-rules.js'

/** Reseña con su pedido (y el restaurante del pedido, para el admin). */
export type ReviewWithOrder = Review & { order: NonNullable<Review['order']> }

interface Extras {
  photos: Map<string, ReviewPhoto[]>
  names: Map<string, string>
}

/**
 * Proyecta reseñas a los DTO de cada rol. Fotos y nombres de toda la página salen en dos consultas
 * (sin N+1). Las URL de las fotos se firman al responder y vencen pronto (S3_DOWNLOAD_URL_TTL).
 */
@Injectable()
export class ReviewPresenter {
  constructor(
    @InjectRepository(ReviewPhoto) private readonly photos: Repository<ReviewPhoto>,
    @InjectRepository(AppUser) private readonly users: Repository<AppUser>,
    private readonly storage: ObjectStorage,
  ) {}

  async toPublic(rows: readonly ReviewWithOrder[]): Promise<PublicReviewDto[]> {
    const extras = await this.extras(rows)
    return Promise.all(rows.map((row) => this.base(row, extras)))
  }

  async toOwn(row: ReviewWithOrder): Promise<OwnReviewDto> {
    const extras = await this.extras([row])
    return { ...(await this.base(row, extras)), orderId: row.orderId, hidden: row.hidden }
  }

  async toRestaurant(rows: readonly ReviewWithOrder[]): Promise<RestaurantReviewDto[]> {
    const extras = await this.extras(rows)
    return Promise.all(rows.map((row) => this.restaurantView(row, extras)))
  }

  async toAdmin(rows: readonly ReviewWithOrder[]): Promise<AdminReviewDto[]> {
    const extras = await this.extras(rows)
    return Promise.all(
      rows.map(async (row) => ({
        ...(await this.restaurantView(row, extras)),
        restaurant: { id: row.order.restaurantId, name: row.order.restaurant?.name ?? '' },
      })),
    )
  }

  private async restaurantView(row: ReviewWithOrder, extras: Extras): Promise<RestaurantReviewDto> {
    return {
      ...(await this.base(row, extras)),
      orderId: row.orderId,
      orderNumber: row.order.orderNumber,
      customerName: extras.names.get(row.order.customerId) ?? 'Cliente Corrientazo',
      reportedAt: row.reportedAt?.toISOString() ?? null,
      hidden: row.hidden,
      moderatedAt: row.moderatedAt?.toISOString() ?? null,
    }
  }

  private async base(row: ReviewWithOrder, extras: Extras): Promise<PublicReviewDto> {
    const photos = extras.photos.get(row.id) ?? []
    return {
      id: row.id,
      foodRating: row.foodRating,
      deliveryRating: row.deliveryRating,
      comment: row.comment,
      recommendations: row.recommendations,
      photos: await Promise.all(
        photos.map(async (photo) => ({
          url: await this.storage.presignDownload(photo.storageKey),
          contentType: photo.contentType,
        })),
      ),
      reviewerName: publicReviewerName(extras.names.get(row.order.customerId)),
      createdAt: row.createdAt.toISOString(),
      response:
        row.restaurantResponse && row.respondedAt
          ? { text: row.restaurantResponse, respondedAt: row.respondedAt.toISOString() }
          : null,
    }
  }

  private async extras(rows: readonly ReviewWithOrder[]): Promise<Extras> {
    if (!rows.length) return { photos: new Map(), names: new Map() }
    const [photos, users] = await Promise.all([
      this.photos.find({
        where: { reviewId: In(rows.map((row) => row.id)) },
        order: { sortOrder: 'ASC' },
      }),
      this.users.find({
        select: { id: true, fullName: true },
        where: { id: In([...new Set(rows.map((row) => row.order.customerId))]) },
      }),
    ])
    const byReview = new Map<string, ReviewPhoto[]>()
    for (const photo of photos) {
      byReview.set(photo.reviewId, [...(byReview.get(photo.reviewId) ?? []), photo])
    }
    return { photos: byReview, names: new Map(users.map((user) => [user.id, user.fullName])) }
  }
}
