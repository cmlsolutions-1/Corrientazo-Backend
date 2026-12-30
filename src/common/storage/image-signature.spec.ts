import { detectImageType } from './image-signature.js'

const bytes = (...values: number[]) => Uint8Array.from(values)
const text = (value: string) => new TextEncoder().encode(value)

describe('detectImageType', () => {
  it('reconoce JPEG, PNG y WebP por su firma', () => {
    expect(detectImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toBe('image/jpeg')
    expect(detectImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      'image/png',
    )
    expect(detectImageType(text('RIFF\u0024\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp')
  })

  it('rechaza texto, HTML, archivos vacíos o cortados y otros RIFF', () => {
    expect(detectImageType(text('hola, no soy una imagen'))).toBeNull()
    expect(detectImageType(text('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull()
    expect(detectImageType(new Uint8Array())).toBeNull()
    expect(detectImageType(bytes(0x89, 0x50, 0x4e))).toBeNull()
    expect(detectImageType(text('RIFF\u0024\u0000\u0000\u0000WAVEfmt '))).toBeNull()
  })
})
