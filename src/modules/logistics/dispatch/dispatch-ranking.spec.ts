import { rankCandidates } from './dispatch-ranking.js'

const candidate = (courierId: string, distanceKm: number | null, load: number) => ({
  courierId,
  serviceCommissionPct: '10.00',
  distanceKm,
  load,
})

describe('rankCandidates (courierCandidates del frontend)', () => {
  it('puntaje = distancia + 1,5 × carga activa', () => {
    const [best] = rankCandidates([candidate('a', 2, 1)])
    expect(best.score).toBe(3.5)
  })

  it('gana el menor puntaje aunque esté más lejos', () => {
    // a: 1 km + 2 pedidos = 4; b: 3 km sin pedidos = 3
    const ranked = rankCandidates([candidate('a', 1, 2), candidate('b', 3, 0)])
    expect(ranked.map((item) => item.courierId)).toEqual(['b', 'a'])
  })

  it('a igual puntaje desempata la menor carga y después la menor distancia', () => {
    // a: 1,5 + 0 = 1,5 (carga 0); b: 0 + 1,5 = 1,5 (carga 1)
    expect(rankCandidates([candidate('b', 0, 1), candidate('a', 1.5, 0)])[0].courierId).toBe('a')
  })

  it('el id desempata para que el orden sea estable', () => {
    const ranked = rankCandidates([candidate('z', 1, 0), candidate('m', 1, 0)])
    expect(ranked.map((item) => item.courierId)).toEqual(['m', 'z'])
  })

  it('quien no tiene posición va después, ordenado por carga', () => {
    const ranked = rankCandidates([
      candidate('sin-pos-1', null, 1),
      candidate('lejos', 9, 3),
      candidate('sin-pos-0', null, 0),
    ])
    expect(ranked.map((item) => item.courierId)).toEqual(['lejos', 'sin-pos-0', 'sin-pos-1'])
    expect(ranked[1].score).toBeNull()
  })

  it('sin candidatos, lista vacía', () => {
    expect(rankCandidates([])).toEqual([])
  })
})
