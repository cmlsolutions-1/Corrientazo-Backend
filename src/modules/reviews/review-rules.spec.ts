import {
  checkStoredPhoto,
  expectedContentType,
  newPhotoKey,
  photoKeyPrefix,
  publicReviewerName,
  reviewBlock,
} from './review-rules.js'

const USER = '8f2b6c1e-4d3a-4b5c-9e7f-0a1b2c3d4e5f'
const OTHER = '11111111-2222-4333-8444-555555555555'
const PHOTO = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

describe('reviewBlock', () => {
  it('solo el cliente del pedido entregado puede reseñar', () => {
    expect(reviewBlock({ customerId: USER, status: 'DELIVERED' }, USER)).toBeNull()
  })

  it('un pedido de otro cliente o inexistente no existe (404)', () => {
    expect(reviewBlock({ customerId: OTHER, status: 'DELIVERED' }, USER)).toBe('NOT_FOUND')
    expect(reviewBlock(null, USER)).toBe('NOT_FOUND')
  })

  it.each([
    'PENDING',
    'CONFIRMED',
    'PREPARING',
    'READY',
    'ON_THE_WAY',
    'NOT_RECEIVED',
    'REJECTED',
    'CANCELLED',
  ] as const)('un pedido %s no se puede reseñar', (status) => {
    expect(reviewBlock({ customerId: USER, status }, USER)).toBe('NOT_DELIVERED')
  })
})

describe('claves de fotos', () => {
  it('genera la clave bajo el prefijo del cliente con la extensión del tipo', () => {
    expect(newPhotoKey(USER, 'image/jpeg', PHOTO)).toBe(`reviews/${USER}/${PHOTO}.jpg`)
    expect(newPhotoKey(USER, 'image/png', PHOTO)).toBe(`reviews/${USER}/${PHOTO}.png`)
    expect(newPhotoKey(USER, 'image/webp', PHOTO)).toBe(`reviews/${USER}/${PHOTO}.webp`)
    expect(newPhotoKey(USER, 'image/webp').startsWith(photoKeyPrefix(USER))).toBe(true)
  })

  it('deduce el tipo esperado solo de una clave propia bien formada', () => {
    expect(expectedContentType(`reviews/${USER}/${PHOTO}.jpg`, USER)).toBe('image/jpeg')
    expect(expectedContentType(`reviews/${USER}/${PHOTO}.webp`, USER)).toBe('image/webp')
  })

  it.each([
    [`reviews/${OTHER}/${PHOTO}.jpg`, 'de otro cliente'],
    [`reviews/${USER}/../${OTHER}/${PHOTO}.jpg`, 'con ..'],
    [`reviews/${USER}/${PHOTO}.gif`, 'con otra extensión'],
    [`reviews/${USER}/foto.jpg`, 'sin uuid'],
    [`otros/${USER}/${PHOTO}.jpg`, 'con otro prefijo'],
    [`reviews/${USER}/${PHOTO}.jpg?x=1`, 'con sufijo'],
  ])('rechaza la clave %s (%s)', (key) => {
    expect(expectedContentType(key, USER)).toBeNull()
  })
})

describe('checkStoredPhoto', () => {
  it('acepta lo que coincide con lo firmado', () => {
    expect(checkStoredPhoto('image/png', { contentType: 'image/png', sizeBytes: 1200 })).toEqual({
      ok: true,
      contentType: 'image/png',
      sizeBytes: 1200,
    })
  })

  it('rechaza lo que no se subió, otro tipo o un tamaño fuera de rango', () => {
    expect(checkStoredPhoto('image/png', null)).toEqual({ ok: false, reason: 'NOT_UPLOADED' })
    expect(checkStoredPhoto('image/png', { contentType: 'text/html', sizeBytes: 10 })).toEqual({
      ok: false,
      reason: 'INVALID_TYPE',
    })
    expect(
      checkStoredPhoto('image/png', { contentType: 'image/png', sizeBytes: 8 * 1024 * 1024 + 1 }),
    ).toEqual({ ok: false, reason: 'TOO_LARGE' })
    expect(checkStoredPhoto('image/png', { contentType: 'image/png', sizeBytes: 0 })).toEqual({
      ok: false,
      reason: 'TOO_LARGE',
    })
  })
})

describe('publicReviewerName', () => {
  it.each([
    ['Camila Ramírez', 'Camila R.'],
    ['  María José   pérez  ', 'María P.'],
    ['Juan', 'Juan'],
    ['', 'Cliente Corrientazo'],
    [null, 'Cliente Corrientazo'],
  ])('%s → %s', (name, expected) => {
    expect(publicReviewerName(name)).toBe(expected)
  })
})
