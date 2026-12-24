import { PasswordHasher } from './password-hasher.js'
import { generateOpaqueToken, hashOpaqueToken } from './opaque-token.js'

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher()

  it('hashea con argon2id y verifica', async () => {
    const hash = await hasher.hash('Demo123!')
    expect(hash).toMatch(/^\$argon2id\$/)
    await expect(hasher.verify(hash, 'Demo123!')).resolves.toBe(true)
    await expect(hasher.verify(hash, 'otra')).resolves.toBe(false)
  })

  it('sin hash (usuario inexistente o solo Google) nunca verifica', async () => {
    await expect(hasher.verify(null, 'Demo123!')).resolves.toBe(false)
    await expect(hasher.verify(undefined, '')).resolves.toBe(false)
  })

  it('un hash corrupto no lanza: simplemente no verifica', async () => {
    await expect(hasher.verify('no-es-argon2', 'x')).resolves.toBe(false)
  })

  it('el hash inutilizable no corresponde a ninguna clave conocida', async () => {
    const hash = await hasher.unusableHash()
    expect(hash).toMatch(/^\$argon2id\$/)
    await expect(hasher.verify(hash, '')).resolves.toBe(false)
  })
})

describe('opaque tokens', () => {
  it('son aleatorios de 256 bits y se guardan como SHA-256 hex', () => {
    const token = generateOpaqueToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(generateOpaqueToken()).not.toBe(token)
    expect(hashOpaqueToken(token)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashOpaqueToken(token)).toBe(hashOpaqueToken(token))
  })
})
