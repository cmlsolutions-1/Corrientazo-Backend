import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import type { DataSource, EntityManager, Repository } from 'typeorm'
import { City } from '../../territory/entities/city.entity.js'
import { CustomerAccountErrors } from '../customer-account.errors.js'
import { AddressDto, type CreateAddressDto, type UpdateAddressDto } from '../dto/address.dto.js'
import { CustomerAddress } from '../entities/customer-address.entity.js'
import type { HousingDetails } from '../housing.js'

const REQUIRED = {
  label: 'Ingresa el nombre de la dirección.',
  cityId: 'Elige la ciudad.',
  sector: 'Ingresa el sector o barrio.',
  addressLine: 'Ingresa la dirección.',
} as const

type WithCity = CustomerAddress & { city: NonNullable<CustomerAddress['city']> }

/**
 * Direcciones del cliente. Reglas:
 * - "Principal" = la primera en el frontend: la primera dirección queda como principal, y al
 *   borrar la principal pasa a serlo la más antigua de las restantes.
 * - Siempre hay una sola principal (`uq_customer_address_default`). Los cambios se serializan
 *   por cliente bloqueando su fila de `app_user`, así dos "hacer principal" simultáneos no
 *   chocan con el índice único.
 * - Borrado físico (ADR-19: el pedido guarda su copia de la dirección).
 */
@Injectable()
export class AddressesService {
  constructor(
    @InjectRepository(CustomerAddress) private readonly addresses: Repository<CustomerAddress>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** Pocas por cliente: sin paginar. La principal primero y luego por antigüedad. */
  async list(userId: string): Promise<AddressDto[]> {
    const rows = await this.addresses.find({
      where: { userId },
      relations: { city: true },
      order: { isDefault: 'DESC', createdAt: 'ASC', id: 'ASC' },
    })
    return rows.map((row) => AddressDto.from(row as WithCity))
  }

  async findOwn(userId: string, id: string): Promise<AddressDto> {
    const address = await this.addresses.findOne({
      where: { id, userId },
      relations: { city: true },
    })
    if (!address) throw CustomerAccountErrors.addressNotFound()
    return AddressDto.from(address as WithCity)
  }

  async create(userId: string, dto: CreateAddressDto): Promise<AddressDto> {
    const missing = (Object.keys(REQUIRED) as Array<keyof typeof REQUIRED>)
      .filter((field) => dto[field] === undefined)
      .map((field) => ({ field, messages: [REQUIRED[field]] }))
    if (missing.length) throw CustomerAccountErrors.validation(missing)
    const coordinates = this.coordinates(dto.latitude ?? null, dto.longitude ?? null)
    await this.assertActiveCity(dto.cityId!)

    const id = await this.dataSource.transaction(async (manager) => {
      await this.lockCustomer(manager, userId)
      const hasDefault = await manager.existsBy(CustomerAddress, { userId, isDefault: true })
      const isDefault = dto.isDefault === true || !hasDefault
      if (isDefault && hasDefault) await this.clearDefault(manager, userId)
      const inserted = await manager.insert(CustomerAddress, {
        userId,
        cityId: dto.cityId!,
        label: dto.label!,
        sector: dto.sector!,
        addressLine: dto.addressLine!,
        reference: dto.reference ?? '',
        ...housingChanges(dto),
        ...coordinates,
        isDefault,
      })
      return (inserted.identifiers[0] as { id: string }).id
    })
    return this.findOwn(userId, id)
  }

  async update(userId: string, id: string, dto: UpdateAddressDto): Promise<AddressDto> {
    if (dto.cityId !== undefined) await this.assertActiveCity(dto.cityId)
    await this.dataSource.transaction(async (manager) => {
      await this.lockCustomer(manager, userId)
      const current = await manager.findOneBy(CustomerAddress, { id, userId })
      if (!current) throw CustomerAccountErrors.addressNotFound()
      if (dto.isDefault === false && current.isDefault) {
        throw CustomerAccountErrors.defaultAddressRequired()
      }

      const changes: Partial<CustomerAddress> = {}
      if (dto.label !== undefined) changes.label = dto.label
      if (dto.cityId !== undefined) changes.cityId = dto.cityId
      if (dto.sector !== undefined) changes.sector = dto.sector
      if (dto.addressLine !== undefined) changes.addressLine = dto.addressLine
      if (dto.reference !== undefined) changes.reference = dto.reference
      Object.assign(changes, housingChanges(dto))
      if (dto.latitude !== undefined || dto.longitude !== undefined) {
        Object.assign(
          changes,
          this.coordinates(
            dto.latitude === undefined ? numberOrNull(current.latitude) : dto.latitude,
            dto.longitude === undefined ? numberOrNull(current.longitude) : dto.longitude,
          ),
        )
      }
      if (dto.isDefault === true && !current.isDefault) {
        await this.clearDefault(manager, userId)
        changes.isDefault = true
      }
      if (Object.keys(changes).length) await manager.update(CustomerAddress, { id }, changes)
    })
    return this.findOwn(userId, id)
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await this.lockCustomer(manager, userId)
      const current = await manager.findOneBy(CustomerAddress, { id, userId })
      if (!current) throw CustomerAccountErrors.addressNotFound()
      await manager.delete(CustomerAddress, { id })
      if (current.isDefault) {
        await manager.query(
          `UPDATE customer_address SET is_default = true
           WHERE id = (SELECT id FROM customer_address WHERE user_id = $1
                       ORDER BY created_at, id LIMIT 1)`,
          [userId],
        )
      }
    })
  }

  /**
   * Mutex por cliente durante la transacción. NO KEY UPDATE no choca con los KEY SHARE de las FK
   * (otras tablas pueden seguir insertando filas del usuario), pero sí con otro NO KEY UPDATE.
   */
  private async lockCustomer(manager: EntityManager, userId: string): Promise<void> {
    await manager.query('SELECT 1 FROM app_user WHERE id = $1 FOR NO KEY UPDATE', [userId])
  }

  private async clearDefault(manager: EntityManager, userId: string): Promise<void> {
    await manager.update(CustomerAddress, { userId, isDefault: true }, { isDefault: false })
  }

  private async assertActiveCity(cityId: string): Promise<void> {
    if (!(await this.cities.existsBy({ id: cityId, active: true }))) {
      throw CustomerAccountErrors.invalidCity()
    }
  }

  /** Ambas coordenadas o ninguna (`ck_customer_address_coords`). */
  private coordinates(
    latitude: number | null,
    longitude: number | null,
  ): Pick<CustomerAddress, 'latitude' | 'longitude'> {
    if ((latitude === null) !== (longitude === null)) {
      throw CustomerAccountErrors.validation([
        {
          field: latitude === null ? 'latitude' : 'longitude',
          messages: ['Envía la latitud y la longitud juntas (o ninguna).'],
        },
      ])
    }
    return {
      latitude: latitude === null ? null : latitude.toFixed(6),
      longitude: longitude === null ? null : longitude.toFixed(6),
    }
  }
}

/** Solo los campos de vivienda enviados (null los borra). */
function housingChanges(dto: UpdateAddressDto): Partial<HousingDetails> {
  const changes: Partial<HousingDetails> = {}
  for (const field of HOUSING_FIELDS) {
    if (dto[field] !== undefined) Object.assign(changes, { [field]: dto[field] })
  }
  return changes
}

const HOUSING_FIELDS = [
  'housingType',
  'complexName',
  'tower',
  'apartment',
  'gateInstructions',
] as const satisfies ReadonlyArray<keyof HousingDetails>

const numberOrNull = (value: string | null): number | null =>
  value === null ? null : Number(value)
