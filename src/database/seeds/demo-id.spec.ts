import { demoId } from './demo-id.js'

describe('demoId', () => {
  it('es determinista y genera UUID v5 válidos', () => {
    expect(demoId('r1')).toBe(demoId('r1'))
    expect(demoId('r1')).not.toBe(demoId('r2'))
    expect(demoId('p12')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })
})
