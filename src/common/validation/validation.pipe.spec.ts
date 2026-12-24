import { HttpException } from '@nestjs/common'
import { IsString, MinLength } from 'class-validator'
import { createValidationPipe } from './validation.pipe.js'

class SampleDto {
  @IsString({ message: 'Ingresa un nombre.' })
  @MinLength(3, { message: 'Mínimo 3 caracteres.' })
  name: string
}

describe('createValidationPipe', () => {
  const pipe = createValidationPipe()
  const metadata = { type: 'body' as const, metatype: SampleDto }

  async function bodyOf(value: unknown) {
    try {
      await pipe.transform(value, metadata)
    } catch (error) {
      return {
        status: (error as HttpException).getStatus(),
        body: (error as HttpException).getResponse(),
      }
    }
    throw new Error('Se esperaba un error de validación')
  }

  it('devuelve VALIDATION_ERROR con los mensajes del DTO por campo', async () => {
    expect(await bodyOf({ name: 'ab' })).toEqual({
      status: 400,
      body: {
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no son válidos.',
        details: [{ field: 'name', messages: ['Mínimo 3 caracteres.'] }],
      },
    })
  })

  it('traduce el rechazo de propiedades no declaradas', async () => {
    const { body } = await bodyOf({ name: 'Ana María', role: 'SUPERADMIN' })
    expect(body).toMatchObject({
      details: [{ field: 'role', messages: ['El campo role no está permitido.'] }],
    })
  })

  it('transforma y deja pasar un cuerpo válido', async () => {
    await expect(pipe.transform({ name: 'Ana María' }, metadata)).resolves.toBeInstanceOf(SampleDto)
  })
})
