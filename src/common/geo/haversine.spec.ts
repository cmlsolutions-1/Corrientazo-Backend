import { HaversineDistanceService } from './haversine-distance.service.js'
import { haversineKm } from './haversine.js'

describe('haversineKm', () => {
  it('es 0 para el mismo punto y simétrica', () => {
    const point = { latitude: 4.5339, longitude: -75.6811 }
    const other = { latitude: 4.5369, longitude: -75.6803 }
    expect(haversineKm(point, point)).toBe(0)
    expect(haversineKm(point, other)).toBeCloseTo(haversineKm(other, point), 12)
  })

  it('un grado de latitud mide unos 111,19 km', () => {
    expect(haversineKm({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(
      111.195,
      2,
    )
  })

  it('Armenia–Pereira en línea recta mide unos 33 km', () => {
    const armenia = { latitude: 4.5339, longitude: -75.6811 }
    const pereira = { latitude: 4.8133, longitude: -75.6961 }
    expect(haversineKm(armenia, pereira)).toBeGreaterThan(30)
    expect(haversineKm(armenia, pereira)).toBeLessThan(33)
  })

  it('el adaptador del puerto devuelve el mismo valor', async () => {
    const from = { latitude: 4.5339, longitude: -75.6811 }
    const to = { latitude: 4.5378, longitude: -75.6744 }
    await expect(new HaversineDistanceService().distanceKm(from, to)).resolves.toBe(
      haversineKm(from, to),
    )
  })
})
