import { HttpException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import { StorageUnavailableError } from '../../../common/storage/object-storage.js'
import type { Env } from '../../../config/env.schema.js'
import { newImageKey } from './image-keys.js'
import { RestaurantImagesService } from './restaurant-images.service.js'

const R1 = '11111111-1111-4111-8111-111111111111'

function setup() {
  const storage = {
    presignUpload: vi.fn(),
    presignDownload: vi.fn((key: string) => Promise.resolve(`https://s3.local/${key}?firma`)),
    stat: vi.fn(),
    readPrefix: vi
      .fn()
      .mockResolvedValue(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])),
  }
  const config = { get: () => 12 * 60 * 60 * 1000 } as unknown as ConfigService<Env, true>
  const service = new RestaurantImagesService(storage, config)
  return { service, storage }
}

async function codeOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpException)
  const exception = error as HttpException
  return { status: exception.getStatus(), body: exception.getResponse() as { code: string } }
}

describe('RestaurantImagesService', () => {
  it('firma las claves del bucket (con la vida de S3_IMAGE_URL_TTL) y deja las URL externas', async () => {
    const { service, storage } = setup()
    const key = newImageKey(R1, 'PRODUCT', 'image/png')
    const items = [
      { imageUrl: key },
      { imageUrl: 'https://images.unsplash.com/a' },
      { imageUrl: null },
    ]
    await service.resolveAll(items)
    expect(items.map((item) => item.imageUrl)).toEqual([
      `https://s3.local/${key}?firma`,
      'https://images.unsplash.com/a',
      null,
    ])
    expect(storage.presignDownload).toHaveBeenCalledTimes(1)
    expect(storage.presignDownload).toHaveBeenCalledWith(key, 43_200)
  })

  it('si no puede firmar, devuelve la imagen como null en vez de fallar', async () => {
    const { service, storage } = setup()
    storage.presignDownload.mockRejectedValueOnce(new Error('sin credenciales'))
    expect(await service.resolve(newImageKey(R1, 'RESTAURANT', 'image/jpeg'))).toBeNull()
  })

  it('assertUsable acepta URL externas sin consultar el almacenamiento', async () => {
    const { service, storage } = setup()
    await service.assertUsable(R1, 'https://ejemplo.com/a.jpg')
    await service.assertUsable(R1, null)
    await service.assertUsable(R1, undefined)
    expect(storage.stat).not.toHaveBeenCalled()
  })

  it('assertUsable rechaza claves de otro restaurante sin consultar el almacenamiento', async () => {
    const { service, storage } = setup()
    const other = newImageKey('22222222-2222-4222-8222-222222222222', 'PRODUCT', 'image/png')
    const { status, body } = await codeOf(service.assertUsable(R1, other))
    expect(status).toBe(422)
    expect(body).toMatchObject({ code: 'INVALID_IMAGE', details: { reason: 'NOT_OWNED' } })
    expect(storage.stat).not.toHaveBeenCalled()
  })

  it('assertUsable exige que la imagen esté subida con su tipo', async () => {
    const { service, storage } = setup()
    const key = newImageKey(R1, 'PRODUCT', 'image/png')
    storage.stat.mockResolvedValueOnce(null)
    expect((await codeOf(service.assertUsable(R1, key))).body).toMatchObject({
      details: { reason: 'NOT_UPLOADED' },
    })
    storage.stat.mockResolvedValueOnce({ contentType: 'image/png', sizeBytes: 1200 })
    await service.assertUsable(R1, key)
  })

  it('assertUsable revisa el contenido real: un texto declarado como PNG es INVALID_CONTENT', async () => {
    const { service, storage } = setup()
    const key = newImageKey(R1, 'PRODUCT', 'image/png')
    storage.stat.mockResolvedValue({ contentType: 'image/png', sizeBytes: 1200 })
    storage.readPrefix.mockResolvedValueOnce(new TextEncoder().encode('hola mundo'))
    expect((await codeOf(service.assertUsable(R1, key))).body).toMatchObject({
      code: 'INVALID_IMAGE',
      details: { reason: 'INVALID_CONTENT' },
    })
    // Un JPEG real con extensión .png tampoco pasa.
    storage.readPrefix.mockResolvedValueOnce(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))
    expect((await codeOf(service.assertUsable(R1, key))).body).toMatchObject({
      details: { reason: 'INVALID_CONTENT' },
    })
  })

  it('traduce la caída del almacenamiento a 503 STORAGE_UNAVAILABLE', async () => {
    const { service, storage } = setup()
    storage.stat.mockRejectedValueOnce(new StorageUnavailableError(new Error('x')))
    const { status, body } = await codeOf(
      service.assertUsable(R1, newImageKey(R1, 'PRODUCT', 'image/png')),
    )
    expect(status).toBe(503)
    expect(body.code).toBe('STORAGE_UNAVAILABLE')
  })
})
