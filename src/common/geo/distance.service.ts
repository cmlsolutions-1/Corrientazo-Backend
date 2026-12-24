export interface GeoPoint {
  latitude: number
  longitude: number
}

/**
 * Puerto de distancias (D-3). Hoy el adaptador es la línea recta (haversine); se puede cambiar
 * por uno de rutas (Google Routes, OSRM) sin tocar a quien lo usa. Es asíncrono por eso.
 */
export abstract class DistanceService {
  /** Distancia entre dos puntos, en kilómetros. */
  abstract distanceKm(from: GeoPoint, to: GeoPoint): Promise<number>
}
