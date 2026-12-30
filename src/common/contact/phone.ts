/**
 * Teléfono colombiano de contacto: celular (3xx xxx xxxx) o fijo con el indicativo nacional
 * (60x xxx xxxx, vigente desde 2021). Se guarda en 10 dígitos, sin +57, espacios ni guiones.
 */
export const CO_PHONE_PATTERN = '^(3[0-9]{9}|60[1-8][0-9]{7})$'
const CO_PHONE = new RegExp(CO_PHONE_PATTERN)

export const PHONE_MESSAGE =
  'Ingresa un celular o fijo colombiano de 10 dígitos (por ejemplo 3001234567).'

/** "+57 300 123-4567" → "3001234567". Devuelve el texto tal cual si no es un teléfono válido. */
export function normalizeColombianPhone(value: string): string {
  const digits = value.replace(/[\s().-]/g, '')
  const local = digits.startsWith('+57') ? digits.slice(3) : digits
  return local.length === 12 && local.startsWith('57') ? local.slice(2) : local
}

export function isColombianPhone(value: string): boolean {
  return CO_PHONE.test(value)
}
