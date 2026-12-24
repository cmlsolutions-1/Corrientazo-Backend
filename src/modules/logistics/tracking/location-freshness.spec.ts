import { isFreshLocation } from './location-freshness.js'

const now = new Date('2026-12-24T17:00:00Z')
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

describe('isFreshLocation (regla de 15 minutos de lib/tracking.ts)', () => {
  it('vigente hasta 15 minutos', () => {
    expect(isFreshLocation(minutesAgo(0), now)).toBe(true)
    expect(isFreshLocation(minutesAgo(15), now)).toBe(true)
  })

  it('vencida después de 15 minutos', () => {
    expect(isFreshLocation(minutesAgo(15.01), now)).toBe(false)
  })

  it('tolera un minuto de reloj adelantado, no más', () => {
    expect(isFreshLocation(minutesAgo(-1), now)).toBe(true)
    expect(isFreshLocation(minutesAgo(-1.5), now)).toBe(false)
  })

  it('sin posición, no hay ubicación', () => {
    expect(isFreshLocation(null, now)).toBe(false)
  })
})
