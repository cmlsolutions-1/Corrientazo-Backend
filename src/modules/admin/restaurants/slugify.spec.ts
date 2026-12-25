import { slugify } from './admin-restaurants.service.js'

describe('slugify (slug del alta de restaurante)', () => {
  it.each([
    ['Cocina de Doña María', 'cocina-de-dona-maria'],
    ['  El Fogón — de la Abuela! ', 'el-fogon-de-la-abuela'],
    ['Ñame & Yuca 24/7', 'name-yuca-24-7'],
    ['¡¡!!', 'restaurante'],
  ])('%s → %s', (name, slug) => {
    expect(slugify(name)).toBe(slug)
    expect(slugify(name)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })
})
