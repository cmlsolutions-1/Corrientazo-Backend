import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AvailabilityService } from './availability/availability.service.js'
import { RestaurantMealService } from './entities/restaurant-meal-service.entity.js'
import { Restaurant } from './entities/restaurant.entity.js'
import { ServiceSchedule } from './entities/service-schedule.entity.js'
import { RestaurantServicesRepository } from './restaurant-services.repository.js'
import { OwnRestaurantController, RestaurantsController } from './restaurants.controller.js'
import { RestaurantsService } from './restaurants.service.js'

@Module({
  imports: [TypeOrmModule.forFeature([Restaurant, RestaurantMealService, ServiceSchedule])],
  controllers: [RestaurantsController, OwnRestaurantController],
  providers: [RestaurantsService, RestaurantServicesRepository, AvailabilityService],
  // El checkout (Fase 5) valida el horario con AvailabilityService.
  exports: [AvailabilityService],
})
export class RestaurantsModule {}
