/**
 * Formato único de error de la API (plan, sección 2): `code` es estable y apto para que el
 * frontend decida; `message` está en español y se puede mostrar tal cual.
 */
export interface ApiErrorBody {
  statusCode: number
  code: string
  message: string
  details?: unknown
}
