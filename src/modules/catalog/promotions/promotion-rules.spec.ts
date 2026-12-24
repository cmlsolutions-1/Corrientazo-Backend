import { findPromotionIssues } from './promotion-rules.js'

const valid = {
  name: 'Almuerzo del día',
  promoPrice: 15000n,
  startsOn: '2026-12-24',
  endsOn: '2026-12-31',
  referencePrice: 18000n,
}

describe('findPromotionIssues (RN-24)', () => {
  it('acepta una promoción válida, incluso de un solo día', () => {
    expect(findPromotionIssues(valid)).toEqual([])
    expect(findPromotionIssues({ ...valid, endsOn: valid.startsOn })).toEqual([])
  })

  it('exige un precio promocional estrictamente menor que el de referencia', () => {
    expect(findPromotionIssues({ ...valid, promoPrice: 18000n })[0].field).toBe('promoPrice')
    expect(findPromotionIssues({ ...valid, promoPrice: 17999n })).toEqual([])
  })

  it('rechaza un fin anterior al inicio y un nombre vacío', () => {
    const issues = findPromotionIssues({ ...valid, name: '  ', endsOn: '2026-12-23' })
    expect(issues.map((issue) => issue.field)).toEqual(['name', 'endsOn'])
  })
})
