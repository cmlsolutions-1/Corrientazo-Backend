import { ApiProperty } from '@nestjs/swagger'
import { HOUSING_TYPES, type HousingType } from '../housing.js'

/** Detalle de vivienda (opcional) de una dirección o de su copia en la entrega. */
export class HousingDetailsDto {
  @ApiProperty({ enum: HOUSING_TYPES, nullable: true, example: 'COMPLEX' })
  housingType: HousingType | null
  @ApiProperty({ type: String, nullable: true, example: 'Conjunto Los Robles' })
  complexName: string | null
  @ApiProperty({ type: String, nullable: true, example: '3' }) tower: string | null
  @ApiProperty({ type: String, nullable: true, example: '502' }) apartment: string | null
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Timbrar al 502; la portería cierra a las 10',
  })
  gateInstructions: string | null
}
