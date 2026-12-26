import { IMAGE_KEY_PATTERN, imageKeyProblem, isStorageKey, newImageKey } from './image-keys.js'

const R1 = '11111111-1111-4111-8111-111111111111'
const R2 = '22222222-2222-4222-8222-222222222222'

describe('image-keys', () => {
  it('crea claves con el prefijo del restaurante y la extensión del tipo', () => {
    const key = newImageKey(R1, 'PRODUCT', 'image/webp')
    expect(key).toMatch(new RegExp(`^restaurants/${R1}/product/[0-9a-f-]{36}\\.webp$`))
    expect(IMAGE_KEY_PATTERN.test(key)).toBe(true)
  })

  it('distingue claves de URL externas', () => {
    expect(isStorageKey('https://images.unsplash.com/x.jpg')).toBe(false)
    expect(isStorageKey('HTTP://ejemplo.com/a.png')).toBe(false)
    expect(isStorageKey(newImageKey(R1, 'RESTAURANT', 'image/png'))).toBe(true)
  })

  it('valida dueño, subida, tipo y tamaño', () => {
    const key = newImageKey(R1, 'RESTAURANT', 'image/jpeg')
    expect(imageKeyProblem(key, R2, undefined)).toBe('NOT_OWNED')
    expect(imageKeyProblem('reviews/x/y.jpg', R1, undefined)).toBe('NOT_OWNED')
    expect(imageKeyProblem(key, R1, undefined)).toBeNull()
    expect(imageKeyProblem(key, R1, null)).toBe('NOT_UPLOADED')
    expect(imageKeyProblem(key, R1, { contentType: 'image/png', sizeBytes: 10 })).toBe(
      'INVALID_TYPE',
    )
    expect(
      imageKeyProblem(key, R1, { contentType: 'image/jpeg', sizeBytes: 9 * 1024 * 1024 }),
    ).toBe('TOO_LARGE')
    expect(imageKeyProblem(key, R1, { contentType: 'image/jpeg', sizeBytes: 1000 })).toBeNull()
  })
})
