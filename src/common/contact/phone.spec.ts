import { isColombianPhone, normalizeColombianPhone } from './phone.js'

describe('teléfono colombiano', () => {
  it.each([
    ['3001234567', '3001234567'],
    ['+57 300 123 4567', '3001234567'],
    ['573001234567', '3001234567'],
    ['(606) 740-0000', '6067400000'],
  ])('normaliza %s', (input, expected) => {
    expect(normalizeColombianPhone(input)).toBe(expected)
    expect(isColombianPhone(normalizeColombianPhone(input))).toBe(true)
  })

  it.each(['300123456', '30012345678', '2001234567', '6091234567', 'abc', ''])(
    'rechaza %s',
    (input) => {
      expect(isColombianPhone(normalizeColombianPhone(input))).toBe(false)
    },
  )
})
