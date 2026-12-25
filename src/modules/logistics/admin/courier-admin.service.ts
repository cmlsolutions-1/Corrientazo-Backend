import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, IsNull, QueryFailedError, type Repository } from 'typeorm'
import type { Page, PageQueryDto } from '../../../common/pagination/page.dto.js'
import { SettlementService } from '../../finance/settlement.service.js'
import { UsersService } from '../../identity/users/users.service.js'
import { City } from '../../territory/entities/city.entity.js'
import { setCourierAvailability } from '../courier/courier-profile.service.js'
import { toIncidentDto } from '../courier/courier.mapper.js'
import { activeLoads } from '../dispatch/dispatch.service.js'
import type {
  AdminCourierDto,
  AdminCouriersQueryDto,
  CourierCompanyDto,
  CreateCourierCompanyDto,
  CreateCourierDto,
  UpdateCourierCompanyDto,
  UpdateCourierDto,
} from '../dto/admin-logistics.dto.js'
import { CourierCompany } from '../entities/courier-company.entity.js'
import { CourierIncident } from '../entities/courier-incident.entity.js'
import { Courier } from '../entities/courier.entity.js'
import { LogisticsErrors } from '../logistics.errors.js'

const uniqueViolation = (error: unknown): string | undefined => {
  if (!(error instanceof QueryFailedError)) return undefined
  const driver = error.driverError as { code?: string; constraint?: string }
  return driver.code === '23505' ? driver.constraint : undefined
}

/** Superadministración: empresas de domiciliarios y domiciliarios (`AdminProviders`). */
@Injectable()
export class CourierAdminService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(CourierCompany) private readonly companies: Repository<CourierCompany>,
    @InjectRepository(Courier) private readonly couriers: Repository<Courier>,
    @InjectRepository(CourierIncident) private readonly incidents: Repository<CourierIncident>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    private readonly users: UsersService,
    private readonly settlements: SettlementService,
  ) {}

  // ---- Empresas ----

  async listCompanies(page: PageQueryDto): Promise<Page<CourierCompanyDto>> {
    const [items, total] = await this.companies.findAndCount({
      order: { name: 'ASC' },
      take: page.limit,
      skip: page.offset,
    })
    return { items: await this.withCourierCount(items), total, ...page }
  }

  async createCompany(dto: CreateCourierCompanyDto): Promise<CourierCompanyDto> {
    const id = await this.saveCompany(async () => {
      const { identifiers } = await this.companies.insert({
        name: dto.name,
        taxId: dto.taxId ?? null,
        phone: dto.phone ?? null,
      })
      return identifiers[0].id as string
    })
    return this.company(id)
  }

  async updateCompany(id: string, dto: UpdateCourierCompanyDto): Promise<CourierCompanyDto> {
    if (!(await this.companies.existsBy({ id }))) throw LogisticsErrors.companyNotFound()
    const changes: Partial<CourierCompany> = {}
    if (dto.name !== undefined) changes.name = dto.name
    if (dto.taxId !== undefined) changes.taxId = dto.taxId
    if (dto.phone !== undefined) changes.phone = dto.phone
    if (dto.active !== undefined) changes.active = dto.active
    if (Object.keys(changes).length) {
      await this.saveCompany(async () => {
        await this.companies.update({ id }, changes)
        return id
      })
    }
    return this.company(id)
  }

  private async company(id: string): Promise<CourierCompanyDto> {
    const company = await this.companies.findOneBy({ id })
    if (!company) throw LogisticsErrors.companyNotFound()
    const [dto] = await this.withCourierCount([company])
    return dto
  }

  private async saveCompany(write: () => Promise<string>): Promise<string> {
    try {
      return await write()
    } catch (error) {
      const constraint = uniqueViolation(error)
      if (constraint === 'uq_courier_company_name') throw LogisticsErrors.companyNameTaken()
      if (constraint === 'uq_courier_company_tax_id') throw LogisticsErrors.companyTaxIdTaken()
      throw error
    }
  }

  private async withCourierCount(items: CourierCompany[]): Promise<CourierCompanyDto[]> {
    const rows = items.length
      ? await this.couriers
          .createQueryBuilder('c')
          .select('c.company_id', 'companyId')
          .addSelect('count(*)::int', 'count')
          .where('c.company_id IN (:...ids)', { ids: items.map((item) => item.id) })
          .groupBy('c.company_id')
          .getRawMany<{ companyId: string; count: number }>()
      : []
    const counts = new Map(rows.map((row) => [row.companyId, row.count]))
    return items.map((company) => ({
      id: company.id,
      name: company.name,
      taxId: company.taxId,
      phone: company.phone,
      active: company.active,
      courierCount: counts.get(company.id) ?? 0,
    }))
  }

  // ---- Domiciliarios ----

  async listCouriers(query: AdminCouriersQueryDto): Promise<Page<AdminCourierDto>> {
    const qb = this.couriers
      .createQueryBuilder('c')
      .innerJoinAndSelect('c.user', 'u')
      .innerJoinAndSelect('c.city', 'city')
      .leftJoinAndSelect('c.company', 'company')
      .orderBy('city.name', 'ASC')
      .addOrderBy('u.full_name', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .take(query.limit)
      .skip(query.offset)
    if (query.cityId) qb.andWhere('c.city_id = :cityId', { cityId: query.cityId })
    if (query.available !== undefined) {
      qb.andWhere('c.available = :available', { available: query.available })
    }
    const [couriers, total] = await qb.getManyAndCount()
    return {
      items: await this.toAdminDtos(couriers),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async courier(id: string): Promise<AdminCourierDto> {
    const courier = await this.couriers.findOne({
      where: { id },
      relations: { user: true, city: true, company: true },
    })
    if (!courier) throw LogisticsErrors.courierNotFound()
    const [dto] = await this.toAdminDtos([courier])
    return dto
  }

  /** Alta con la invitación de la Fase 1 (sin contraseña de demostración). */
  async createCourier(dto: CreateCourierDto, now = new Date()): Promise<AdminCourierDto> {
    await this.assertCity(dto.cityId)
    if (dto.companyId) await this.assertCompany(dto.companyId)
    // Copia de la comisión por defecto vigente en su ciudad (como `AdminProviders`).
    const serviceCommissionPct = await this.settlements.defaultDeliveryCommissionPct(
      dto.cityId,
      now,
    )
    let courierId = ''
    await this.users.inviteProvider(
      { email: dto.email, fullName: dto.fullName, role: 'COURIER' },
      async (manager, user) => {
        const { identifiers } = await manager.insert(Courier, {
          userId: user.id,
          cityId: dto.cityId,
          companyId: dto.companyId ?? null,
          phone: dto.phone,
          vehicleType: dto.vehicleType ?? null,
          vehiclePlate: dto.vehiclePlate ?? null,
          serviceCommissionPct,
        })
        courierId = identifiers[0].id as string
      },
    )
    return this.courier(courierId)
  }

  async updateCourier(id: string, dto: UpdateCourierDto): Promise<AdminCourierDto> {
    if (!(await this.couriers.existsBy({ id }))) throw LogisticsErrors.courierNotFound()
    if (dto.companyId) await this.assertCompany(dto.companyId)
    const changes: Partial<Courier> = {}
    if (dto.phone !== undefined) changes.phone = dto.phone
    if (dto.companyId !== undefined) changes.companyId = dto.companyId
    if (dto.vehicleType !== undefined) changes.vehicleType = dto.vehicleType
    if (dto.vehiclePlate !== undefined) changes.vehiclePlate = dto.vehiclePlate
    // Los pedidos ya creados conservan su porcentaje (ADR-14).
    if (dto.serviceCommissionPct !== undefined) {
      changes.serviceCommissionPct = dto.serviceCommissionPct.toFixed(2)
    }
    if (Object.keys(changes).length) await this.couriers.update({ id }, changes)
    // Hallazgo 50: "Conectar" con una novedad abierta es 409, no se fuerza.
    if (dto.available !== undefined)
      await setCourierAvailability(this.dataSource, id, dto.available)
    return this.courier(id)
  }

  private async assertCity(cityId: string): Promise<void> {
    if (!(await this.cities.existsBy({ id: cityId }))) throw LogisticsErrors.cityNotFound()
  }

  private async assertCompany(companyId: string): Promise<void> {
    if (!(await this.companies.existsBy({ id: companyId }))) {
      throw LogisticsErrors.companyNotFound()
    }
  }

  private async toAdminDtos(couriers: Courier[]): Promise<AdminCourierDto[]> {
    const ids = couriers.map((courier) => courier.id)
    const [loads, open] = await Promise.all([
      activeLoads(this.dataSource.manager, ids),
      ids.length
        ? this.incidents.find({
            where: ids.map((courierId) => ({ courierId, resolvedAt: IsNull() })),
          })
        : Promise.resolve([]),
    ])
    const incidentOf = new Map(open.map((incident) => [incident.courierId, incident]))
    return couriers.map((courier) => {
      const user = courier.user!
      const incident = incidentOf.get(courier.id)
      return {
        id: courier.id,
        user: { id: user.id, name: user.fullName, email: user.email, active: user.active },
        phone: courier.phone,
        city: { id: courier.city!.id, name: courier.city!.name },
        company: courier.company ? { id: courier.company.id, name: courier.company.name } : null,
        vehicleType: courier.vehicleType,
        vehiclePlate: courier.vehiclePlate,
        available: courier.available,
        serviceCommissionPct: courier.serviceCommissionPct,
        openIncident: incident ? toIncidentDto(incident) : null,
        activeDeliveries: loads.get(courier.id) ?? 0,
        assignable: courier.available && !incident && user.active,
      }
    })
  }
}
