import { moneyTransformer } from './money.transformer.js'

describe('moneyTransformer', () => {
  it('convierte el texto de PostgreSQL en bigint', () => {
    expect(moneyTransformer.from('12000')).toBe(12000n)
    expect(moneyTransformer.from('999999999999')).toBe(999999999999n)
    expect(moneyTransformer.from(null)).toBeNull()
  })

  it('rechaza valores no enteros que vengan de la base de datos', () => {
    expect(() => moneyTransformer.from('12.5')).toThrow(TypeError)
  })

  it('serializa bigint como texto y conserva null', () => {
    expect(moneyTransformer.to(31000n)).toBe('31000')
    expect(moneyTransformer.to(null)).toBeNull()
    expect(moneyTransformer.to(undefined)).toBeUndefined()
  })

  it('no acepta number para evitar montos en punto flotante', () => {
    expect(() => moneyTransformer.to(12000.5 as unknown as bigint)).toThrow(TypeError)
    expect(() => moneyTransformer.to(12000 as unknown as bigint)).toThrow(TypeError)
  })
})
