import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository, SelectQueryBuilder } from 'typeorm'
import type { Page, PageQueryDto } from '../../common/pagination/page.dto.js'
import { RestaurantOwnershipService } from '../restaurants/restaurant-ownership.service.js'
import type { AdminReviewDto, AdminReviewsQueryDto, RestaurantReviewDto } from './dto/review.dto.js'
import { Review } from './entities/review.entity.js'
import { ReviewPresenter, type ReviewWithOrder } from './review.presenter.js'
import { ReviewsErrors } from './reviews.errors.js'

/**
 * Respuesta y reporte del restaurante (solo reseñas de sus pedidos) y moderación del admin.
 * Cada cambio es un `UPDATE … WHERE <estado esperado>`: dos clics simultáneos se aplican una vez y
 * el segundo recibe 409.
 *
 * Estados: un reporte pendiente es `reported_at` sin `moderated_at` (la cola). El admin oculta
 * (`hidden`) o mantiene visible; las dos decisiones fijan `moderated_*` y cierran el reporte. Una
 * reseña ya moderada no se vuelve a reportar ni se retira su reporte (D-25).
 */
@Injectable()
export class ReviewModerationService {
  constructor(
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    private readonly ownership: RestaurantOwnershipService,
    private readonly presenter: ReviewPresenter,
  ) {}

  // ---- Restaurante ----

  async listOwn(ownerUserId: string, page: PageQueryDto): Promise<Page<RestaurantReviewDto>> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const [rows, total] = await this.withOrder()
      .where('o.restaurantId = :restaurantId', { restaurantId })
      .orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .offset(page.offset)
      .limit(page.limit)
      .getManyAndCount()
    return {
      items: await this.presenter.toRestaurant(rows as ReviewWithOrder[]),
      total,
      limit: page.limit,
      offset: page.offset,
    }
  }

  async respond(ownerUserId: string, id: string, response: string): Promise<RestaurantReviewDto> {
    await this.findOwned(ownerUserId, id)
    const result = await this.reviews
      .createQueryBuilder()
      .update(Review)
      .set({ restaurantResponse: response, respondedAt: () => 'now()' })
      .where('id = :id AND restaurant_response IS NULL', { id })
      .execute()
    if (result.affected !== 1) throw ReviewsErrors.alreadyResponded()
    return this.ownView(id)
  }

  async report(ownerUserId: string, id: string): Promise<RestaurantReviewDto> {
    const review = await this.findOwned(ownerUserId, id)
    const result = await this.reviews
      .createQueryBuilder()
      .update(Review)
      .set({ reportedAt: () => 'now()' })
      .where('id = :id AND reported_at IS NULL AND moderated_at IS NULL', { id })
      .execute()
    if (result.affected !== 1) {
      throw review.moderatedAt ? ReviewsErrors.alreadyModerated() : ReviewsErrors.alreadyReported()
    }
    return this.ownView(id)
  }

  /** "Retirar reporte" del frontend: solo mientras nadie lo ha revisado. */
  async withdrawReport(ownerUserId: string, id: string): Promise<RestaurantReviewDto> {
    const review = await this.findOwned(ownerUserId, id)
    const result = await this.reviews
      .createQueryBuilder()
      .update(Review)
      .set({ reportedAt: null })
      .where('id = :id AND reported_at IS NOT NULL AND moderated_at IS NULL', { id })
      .execute()
    if (result.affected !== 1) {
      throw review.moderatedAt ? ReviewsErrors.alreadyModerated() : ReviewsErrors.notReported()
    }
    return this.ownView(id)
  }

  // ---- Admin ----

  async listForModeration(query: AdminReviewsQueryDto): Promise<Page<AdminReviewDto>> {
    const builder = this.withOrder().innerJoinAndSelect('o.restaurant', 'rest')
    if (query.status === 'REPORTED') {
      builder
        .where('r.reportedAt IS NOT NULL AND r.moderatedAt IS NULL')
        .orderBy('r.reportedAt', 'ASC')
    } else {
      if (query.status === 'HIDDEN') builder.where('r.hidden = true')
      builder.orderBy('r.createdAt', 'DESC')
    }
    const [rows, total] = await builder
      .addOrderBy('r.id', 'ASC')
      .offset(query.offset)
      .limit(query.limit)
      .getManyAndCount()
    return {
      items: await this.presenter.toAdmin(rows as ReviewWithOrder[]),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async hide(adminUserId: string, id: string): Promise<AdminReviewDto> {
    await this.findAny(id)
    const result = await this.reviews
      .createQueryBuilder()
      .update(Review)
      .set({ hidden: true, moderatedAt: () => 'now()', moderatedByUserId: adminUserId })
      .where('id = :id AND hidden = false', { id })
      .execute()
    if (result.affected !== 1) throw ReviewsErrors.alreadyHidden()
    return this.adminView(id)
  }

  /** Vuelve a mostrar una oculta o descarta el reporte pendiente (la deja visible). */
  async restore(adminUserId: string, id: string): Promise<AdminReviewDto> {
    await this.findAny(id)
    const result = await this.reviews
      .createQueryBuilder()
      .update(Review)
      .set({ hidden: false, moderatedAt: () => 'now()', moderatedByUserId: adminUserId })
      .where('id = :id AND (hidden = true OR (reported_at IS NOT NULL AND moderated_at IS NULL))', {
        id,
      })
      .execute()
    if (result.affected !== 1) throw ReviewsErrors.nothingToRestore()
    return this.adminView(id)
  }

  // ---- Lecturas ----

  private withOrder(): SelectQueryBuilder<Review> {
    return this.reviews.createQueryBuilder('r').innerJoinAndSelect('r.order', 'o')
  }

  /** La reseña de otro restaurante no existe para quien pregunta (404). */
  private async findOwned(ownerUserId: string, id: string): Promise<Review> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const review = await this.withOrder()
      .where('r.id = :id AND o.restaurantId = :restaurantId', { id, restaurantId })
      .getOne()
    if (!review) throw ReviewsErrors.reviewNotFound()
    return review
  }

  private async findAny(id: string): Promise<Review> {
    const review = await this.reviews.findOneBy({ id })
    if (!review) throw ReviewsErrors.reviewNotFound()
    return review
  }

  private async ownView(id: string): Promise<RestaurantReviewDto> {
    const review = await this.withOrder().where('r.id = :id', { id }).getOneOrFail()
    const [dto] = await this.presenter.toRestaurant([review as ReviewWithOrder])
    return dto
  }

  private async adminView(id: string): Promise<AdminReviewDto> {
    const review = await this.withOrder()
      .innerJoinAndSelect('o.restaurant', 'rest')
      .where('r.id = :id', { id })
      .getOneOrFail()
    const [dto] = await this.presenter.toAdmin([review as ReviewWithOrder])
    return dto
  }
}
