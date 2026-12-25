import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { StorageModule } from '../../common/storage/storage.module.js'
import { Product } from '../catalog/entities/product.entity.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { Restaurant } from '../restaurants/entities/restaurant.entity.js'
import { RestaurantsModule } from '../restaurants/restaurants.module.js'
import { ReviewPhoto } from './entities/review-photo.entity.js'
import { Review } from './entities/review.entity.js'
import { ReviewModerationService } from './review-moderation.service.js'
import { ReviewPresenter } from './review.presenter.js'
import {
  AdminReviewsController,
  CustomerReviewsController,
  PublicReviewsController,
  RestaurantReviewsController,
} from './reviews.controller.js'
import { ReviewsService } from './reviews.service.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([Review, ReviewPhoto, CustomerOrder, Restaurant, Product, AppUser]),
    StorageModule,
    RestaurantsModule,
  ],
  controllers: [
    CustomerReviewsController,
    PublicReviewsController,
    RestaurantReviewsController,
    AdminReviewsController,
  ],
  providers: [ReviewsService, ReviewModerationService, ReviewPresenter],
})
export class ReviewsModule {}
