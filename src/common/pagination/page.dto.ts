import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, Max, Min } from 'class-validator'

export const MAX_PAGE_SIZE = 100

/** Paginación por desplazamiento para listados acotados (`?limit=&offset=`). */
export class PageQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: MAX_PAGE_SIZE, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit debe ser un número entero.' })
  @Min(1, { message: 'limit debe ser al menos 1.' })
  @Max(MAX_PAGE_SIZE, { message: `limit no puede ser mayor que ${MAX_PAGE_SIZE}.` })
  limit = 20

  @ApiPropertyOptional({ type: Number, minimum: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'offset debe ser un número entero.' })
  @Min(0, { message: 'offset no puede ser negativo.' })
  offset = 0
}

/** Forma uniforme de una página: `{ items, total, limit, offset }`. */
export interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}
