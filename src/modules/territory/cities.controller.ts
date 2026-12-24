import { Controller, Get, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Repository } from 'typeorm'
import { Public } from '../../common/auth/auth.decorators.js'
import { CityDto } from './dto/city.dto.js'
import { City } from './entities/city.entity.js'

@Injectable()
export class CitiesService {
  constructor(@InjectRepository(City) private readonly cities: Repository<City>) {}

  /** Catálogo pequeño (ADR-15): se devuelve completo, sin paginar. */
  async listActive(): Promise<CityDto[]> {
    const cities = await this.cities.find({
      where: { active: true },
      order: { name: 'ASC', department: 'ASC' },
    })
    return cities.map((city) => CityDto.from(city))
  }
}

@ApiTags('cities')
@Controller('cities')
export class CitiesController {
  constructor(private readonly cities: CitiesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Ciudades activas donde opera la plataforma' })
  @ApiOkResponse({ type: CityDto, isArray: true })
  list(): Promise<CityDto[]> {
    return this.cities.listActive()
  }
}
