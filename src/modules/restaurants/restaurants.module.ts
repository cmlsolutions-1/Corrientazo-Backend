import { StorageModule } from '../../common/storage/storage.module.js'
import { RestaurantImagesService } from './images/restaurant-images.service.js'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AvailabilityService } from './availability/availability.service.js'
import { RestaurantMealService } from './entities/restaurant-meal-service.entity.js'
import { Restaurant } from './entities/restaurant.entity.js'
import { ServiceSchedule } from './entities/service-schedule.entity.js'
import { RestaurantRatingsRepository } from './restaurant-ratings.repository.js'
import { RestaurantOwnershipService } from './restaurant-ownership.service.js'
import { RestaurantServicesRepository } from './restaurant-services.repository.js'
import { OwnRestaurantController, RestaurantsController } from './restaurants.controller.js'
import { RestaurantsService } from './restaurants.service.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([Restaurant, RestaurantMealService, ServiceSchedule]),
    StorageModule,
  ],
  controllers: [RestaurantsController, OwnRestaurantController],
  providers: [
    RestaurantsService,
    RestaurantServicesRepository,
    AvailabilityService,
    RestaurantOwnershipService,
    RestaurantRatingsRepository,
    RestaurantImagesService,
  ],
  // El checkout (Fase 5) valida el horario con AvailabilityService; el catálogo resuelve el
  // restaurante propio con RestaurantOwnershipService; las imágenes del catálogo se resuelven con
  // RestaurantImagesService.
  exports: [AvailabilityService, RestaurantOwnershipService, RestaurantImagesService],
})
export class RestaurantsModule {}
