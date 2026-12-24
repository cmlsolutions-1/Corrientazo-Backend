import { ApiProperty } from '@nestjs/swagger'
import type { City } from '../entities/city.entity.js'

export class CityDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty({ example: 'Armenia' }) name: string
  @ApiProperty({ example: 'Quindío' }) department: string

  static from(city: City): CityDto {
    return { id: city.id, name: city.name, department: city.department }
  }
}
