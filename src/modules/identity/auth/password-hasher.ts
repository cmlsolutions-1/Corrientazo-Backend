import { Injectable } from '@nestjs/common'
import { argon2id, hash, verify } from 'argon2'
import { randomBytes } from 'node:crypto'

/** argon2id con los parámetros por defecto de `argon2` (m = 64 MiB, t = 3, p = 4). */
@Injectable()
export class PasswordHasher {
  /** Hash de una clave que nadie conoce: sirve para igualar tiempos y para cuentas invitadas. */
  private readonly dummyHash = this.hash(randomBytes(32).toString('base64url'))

  hash(plain: string): Promise<string> {
    return hash(plain, { type: argon2id })
  }

  /**
   * Verifica la clave. Sin hash (usuario inexistente o solo con Google) compara contra un hash
   * ficticio para que la respuesta tarde lo mismo y no revele si el correo existe.
   */
  async verify(storedHash: string | null | undefined, plain: string): Promise<boolean> {
    if (!storedHash) {
      await verify(await this.dummyHash, plain).catch(() => false)
      return false
    }
    return verify(storedHash, plain).catch(() => false)
  }

  /**
   * Hash de una clave aleatoria descartada. `ck_app_user_credentials` exige `password_hash` en
   * los roles distintos de CUSTOMER, así que una cuenta invitada guarda esto hasta que el
   * proveedor fije su clave con el enlace de un solo uso.
   */
  unusableHash(): Promise<string> {
    return this.hash(randomBytes(32).toString('base64url'))
  }
}
