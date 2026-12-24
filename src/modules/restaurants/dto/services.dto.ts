import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator'
import type { AvailabilityReason } from '../availability/availability.js'
import { MEAL_SERVICES, type MealService } from '../entities/restaurant-meal-service.entity.js'

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const TIME_MESSAGE = 'Usa una hora con formato HH:MM (00:00 a 23:59).'
const MEAL_SERVICE_MESSAGE = `El servicio debe ser uno de: ${MEAL_SERVICES.join(', ')}.`

export class ScheduleSlotDto {
  @ApiProperty({ minimum: 0, maximum: 6, description: '0 = domingo … 6 = sábado' })
  @IsInt({ message: 'El día debe ser un número de 0 (domingo) a 6 (sábado).' })
  @Min(0, { message: 'El día debe ser un número de 0 (domingo) a 6 (sábado).' })
  @Max(6, { message: 'El día debe ser un número de 0 (domingo) a 6 (sábado).' })
  weekday: number

  @ApiProperty({ example: '11:00' })
  @Matches(TIME_PATTERN, { message: TIME_MESSAGE })
  opensAt: string

  @ApiProperty({ example: '16:30' })
  @Matches(TIME_PATTERN, { message: TIME_MESSAGE })
  closesAt: string
}

export class MealServiceScheduleDto {
  @ApiProperty({ enum: MEAL_SERVICES })
  @IsIn(MEAL_SERVICES, { message: MEAL_SERVICE_MESSAGE })
  mealService: MealService

  @ApiProperty()
  @IsBoolean({ message: 'active debe ser verdadero o falso.' })
  active: boolean

  @ApiProperty({ type: ScheduleSlotDto, isArray: true, description: 'Una franja por día' })
  @IsArray({ message: 'schedules debe ser una lista.' })
  @ArrayMaxSize(7, { message: 'Un servicio tiene como máximo una franja por día (7).' })
  @ValidateNested({ each: true })
  @Type(() => ScheduleSlotDto)
  schedules: ScheduleSlotDto[]
}

/** Cuerpo de `PUT /restaurant/me/services`: reemplaza los servicios enviados. */
export class UpdateServicesDto {
  @ApiProperty({ type: MealServiceScheduleDto, isArray: true })
  @IsArray({ message: 'services debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Envía al menos un servicio.' })
  @ArrayMaxSize(MEAL_SERVICES.length, { message: 'Hay como máximo tres servicios.' })
  @ValidateNested({ each: true })
  @Type(() => MealServiceScheduleDto)
  services: MealServiceScheduleDto[]
}

export class ServicesResponseDto {
  @ApiProperty({ type: MealServiceScheduleDto, isArray: true }) services: MealServiceScheduleDto[]
}

const toList = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.split(',').map((item) => item.trim()) : value

export class AvailabilityQueryDto {
  @ApiProperty({
    enum: MEAL_SERVICES,
    isArray: true,
    description: 'Servicios a evaluar (repetido o separado por comas)',
    example: 'LUNCH',
  })
  @Transform(toList)
  @IsArray({ message: 'mealServices debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Indica al menos un servicio.' })
  @IsIn(MEAL_SERVICES, { each: true, message: MEAL_SERVICE_MESSAGE })
  mealServices: MealService[]

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Momento a evaluar; por defecto, ahora',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Selecciona una fecha y una hora válidas.' })
  at?: string
}

export class AvailabilityResponseDto {
  @ApiProperty() ok: boolean
  @ApiProperty({
    enum: [
      'AVAILABLE',
      'RESTAURANT_INACTIVE',
      'SERVICE_INACTIVE',
      'DAY_NOT_OFFERED',
      'OUT_OF_HOURS',
    ],
  })
  reason: AvailabilityReason
  @ApiProperty({ example: 'Horario compatible' }) message: string
  @ApiPropertyOptional({ enum: MEAL_SERVICES }) mealService?: MealService
  @ApiProperty({ format: 'date-time' }) evaluatedAt: string
}
