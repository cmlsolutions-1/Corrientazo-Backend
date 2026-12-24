import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import { type DataSource, IsNull, QueryFailedError, type Repository } from 'typeorm'
import type { Page, PageQueryDto } from '../../../common/pagination/page.dto.js'
import type {
  CourierIncidentDto,
  CourierProfileDto,
  LocationDto,
  ReportIncidentDto,
} from '../dto/courier.dto.js'
import { CourierIncident } from '../entities/courier-incident.entity.js'
import { Courier } from '../entities/courier.entity.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { activeLoads } from '../dispatch/dispatch.service.js'
import { LOCATION_CLOCK_SKEW_MS, LOCATION_MAX_AGE_MS } from '../tracking/location-freshness.js'
import { toIncidentDto } from './courier.mapper.js'

const isPgError = (error: unknown, code: string, constraint?: string) => {
  if (!(error instanceof QueryFailedError)) return false
  const driver = error.driverError as { code?: string; constraint?: string }
  return driver.code === code && (constraint === undefined || driver.constraint === constraint)
}

/** `trg_courier_availability_guard` lanza check_violation sin restricción asociada. */
const isAvailabilityGuard = (error: unknown) =>
  isPgError(error, '23514') &&
  (error as QueryFailedError).message.includes('tiene una novedad abierta')

/**
 * Perfil del domiciliario: disponibilidad, novedades y la posición compartida (ADR-25). Todo se
 * resuelve por el usuario del token; no hay ids de domiciliario en las rutas.
 */
@Injectable()
export class CourierProfileService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Courier) private readonly couriers: Repository<Courier>,
    @InjectRepository(CourierIncident) private readonly incidents: Repository<CourierIncident>,
  ) {}

  /** El domiciliario del usuario autenticado; 404 si la cuenta no tiene perfil. */
  async courierOf(userId: string): Promise<Courier> {
    const courier = await this.couriers.findOne({ where: { userId } })
    if (!courier) throw LogisticsErrors.courierNotFound()
    return courier
  }

  async profile(userId: string): Promise<CourierProfileDto> {
    const courier = await this.couriers.findOne({
      where: { userId },
      relations: { user: true, city: true, company: true },
    })
    if (!courier) throw LogisticsErrors.courierNotFound()
    const [openIncident, loads] = await Promise.all([
      this.openIncident(courier.id),
      activeLoads(this.dataSource.manager, [courier.id]),
    ])
    return {
      id: courier.id,
      name: courier.user!.fullName,
      email: courier.user!.email,
      phone: courier.phone,
      city: { id: courier.city!.id, name: courier.city!.name },
      company: courier.company ? { id: courier.company.id, name: courier.company.name } : null,
      vehicleType: courier.vehicleType,
      vehiclePlate: courier.vehiclePlate,
      available: courier.available,
      serviceCommissionPct: courier.serviceCommissionPct,
      openIncident: openIncident ? toIncidentDto(openIncident) : null,
      activeDeliveries: loads.get(courier.id) ?? 0,
      sharingLocation: courier.locationUpdatedAt !== null,
    }
  }

  /**
   * Conectarse o desconectarse. Con una novedad abierta no puede conectarse (hallazgo 50): lo
   * valida el servicio y, si una novedad entra a la vez, `trg_courier_availability_guard`.
   */
  async setAvailability(userId: string, available: boolean): Promise<CourierProfileDto> {
    const courier = await this.courierOf(userId)
    await setCourierAvailability(this.dataSource, courier.id, available)
    return this.profile(userId)
  }

  async reportIncident(userId: string, dto: ReportIncidentDto): Promise<CourierIncidentDto> {
    const courier = await this.courierOf(userId)
    try {
      // `trg_courier_incident_goes_offline` lo desconecta en la misma sentencia.
      const { identifiers } = await this.incidents.insert({
        courierId: courier.id,
        incidentType: dto.type,
        note: dto.note,
      })
      return toIncidentDto(
        await this.incidents.findOneByOrFail({ id: identifiers[0].id as string }),
      )
    } catch (error) {
      if (isPgError(error, '23505', 'uq_courier_incident_open')) {
        throw LogisticsErrors.incidentAlreadyOpen()
      }
      throw error
    }
  }

  /** Resolver la propia novedad (como el frontend). Sigue fuera de línea hasta conectarse. */
  async resolveIncident(userId: string, incidentId: string): Promise<CourierIncidentDto> {
    const courier = await this.courierOf(userId)
    const result = await this.incidents
      .createQueryBuilder()
      .update()
      .set({ resolvedAt: () => 'now()', resolvedByUserId: userId })
      .where('id = :incidentId AND courier_id = :courierId AND resolved_at IS NULL', {
        incidentId,
        courierId: courier.id,
      })
      .execute()
    const incident = await this.incidents.findOneBy({ id: incidentId, courierId: courier.id })
    if (!incident) throw LogisticsErrors.incidentNotFound()
    if (result.affected !== 1) throw LogisticsErrors.incidentAlreadyResolved()
    return toIncidentDto(incident)
  }

  async incidentHistory(userId: string, page: PageQueryDto): Promise<Page<CourierIncidentDto>> {
    const courier = await this.courierOf(userId)
    const [items, total] = await this.incidents.findAndCount({
      where: { courierId: courier.id },
      order: { reportedAt: 'DESC', id: 'ASC' },
      take: page.limit,
      skip: page.offset,
    })
    return { items: items.map(toIncidentDto), total, ...page }
  }

  /**
   * Publica la posición (ADR-25: solo la última, sin historial). Solo mientras lleva un pedido
   * recogido y EN_CAMINO, que es cuando el cliente la puede ver.
   */
  async shareLocation(userId: string, dto: LocationDto, now = new Date()): Promise<void> {
    const at = new Date(dto.at)
    const age = now.getTime() - at.getTime()
    if (age > LOCATION_MAX_AGE_MS || age < -LOCATION_CLOCK_SKEW_MS) {
      throw LogisticsErrors.locationStale()
    }
    const courier = await this.courierOf(userId)
    const result = await this.couriers
      .createQueryBuilder()
      .update()
      .set({
        currentLatitude: dto.latitude.toFixed(6),
        currentLongitude: dto.longitude.toFixed(6),
        locationAccuracyM: dto.accuracy === undefined ? null : dto.accuracy.toFixed(1),
        locationUpdatedAt: at,
      })
      .where(
        `id = :courierId AND EXISTS (
           SELECT 1 FROM delivery d JOIN customer_order o ON o.id = d.order_id
           WHERE d.courier_id = :courierId AND o.status = 'ON_THE_WAY'
             AND d.picked_up_at IS NOT NULL)`,
        { courierId: courier.id },
      )
      .execute()
    if (result.affected !== 1) throw LogisticsErrors.locationNotAllowed()
  }

  /** Dejar de compartir: borra la posición. Idempotente. */
  async stopSharing(userId: string): Promise<void> {
    const courier = await this.courierOf(userId)
    await this.couriers.update(
      { id: courier.id },
      {
        currentLatitude: null,
        currentLongitude: null,
        locationAccuracyM: null,
        locationUpdatedAt: null,
      },
    )
  }

  private openIncident(courierId: string): Promise<CourierIncident | null> {
    return this.incidents.findOne({ where: { courierId, resolvedAt: IsNull() } })
  }
}

/** Fija `courier.available` validando la novedad abierta (lo comparten domiciliario y admin). */
export async function setCourierAvailability(
  dataSource: DataSource,
  courierId: string,
  available: boolean,
): Promise<void> {
  if (available) {
    const open = await dataSource.manager.exists(CourierIncident, {
      where: { courierId, resolvedAt: IsNull() },
    })
    if (open) throw LogisticsErrors.openIncident()
  }
  try {
    await dataSource.manager.update(Courier, { id: courierId }, { available })
  } catch (error) {
    if (isAvailabilityGuard(error)) throw LogisticsErrors.openIncident()
    throw error
  }
}
