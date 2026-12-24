import { Injectable } from '@nestjs/common'
import { DistanceService, type GeoPoint } from './distance.service.js'
import { haversineKm } from './haversine.js'

/** Adaptador provisional de D-3: línea recta, sin APIs externas. */
@Injectable()
export class HaversineDistanceService extends DistanceService {
  distanceKm(from: GeoPoint, to: GeoPoint): Promise<number> {
    return Promise.resolve(haversineKm(from, to))
  }
}
