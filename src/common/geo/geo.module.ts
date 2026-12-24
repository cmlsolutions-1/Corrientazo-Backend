import { Module } from '@nestjs/common'
import { DistanceService } from './distance.service.js'
import { HaversineDistanceService } from './haversine-distance.service.js'

@Module({
  providers: [{ provide: DistanceService, useClass: HaversineDistanceService }],
  exports: [DistanceService],
})
export class GeoModule {}
