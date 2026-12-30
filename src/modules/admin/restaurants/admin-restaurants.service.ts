import { randomBytes } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource, type EntityManager, In } from 'typeorm'
import type { Page } from '../../../common/pagination/page.dto.js'
import { PayoutAccount } from '../../finance/entities/payout-account.entity.js'
import { FinanceErrors } from '../../finance/finance.errors.js'
import { toPayoutAccountDto } from '../../finance/payouts/payout-accounts.service.js'
import { SettlementService } from '../../finance/settlement.service.js'
import { UsersService } from '../../identity/users/users.service.js'
import {
  MEAL_SERVICES,
  RestaurantMealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import {
  RESTAURANT_EVENTS,
  RestaurantSuspendedEvent,
} from '../../restaurants/events/restaurant-events.js'
import { ServiceSchedule } from '../../restaurants/entities/service-schedule.entity.js'
import { City } from '../../territory/entities/city.entity.js'
import type {
  AdminRestaurantDto,
  AdminRestaurantsQueryDto,
  CreateRestaurantDto,
  UpdateAdminRestaurantDto,
} from './admin-restaurant.dto.js'

/** Franja con la que nacen los servicios (inactivos), como `AdminProviders` del frontend. */
const DEFAULT_SCHEDULE = { weekdays: [0, 1, 2, 3, 4, 5, 6], opensAt: '06:00', closesAt: '22:00' }

/** `normalize(name).replace(/[^a-z0-9]+/g, '-')` del frontend, sin guiones en los bordes. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '')
  return slug || 'restaurante'
}

/** Superadministración de restaurantes (`AdminProviders`): alta, comisión y suspensión. */
@Injectable()
export class AdminRestaurantsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly settlements: SettlementService,
    private readonly events: EventEmitter2,
  ) {}

  async list(query: AdminRestaurantsQueryDto): Promise<Page<AdminRestaurantDto>> {
    const qb = this.dataSource.manager
      .createQueryBuilder(Restaurant, 'r')
      .innerJoinAndSelect('r.city', 'c')
      .innerJoinAndSelect('r.owner', 'u')
      .orderBy('c.name', 'ASC')
      .addOrderBy('r.name', 'ASC')
      .addOrderBy('r.id', 'ASC')
      .take(query.limit)
      .skip(query.offset)
    if (query.cityId) qb.andWhere('r.city_id = :cityId', { cityId: query.cityId })
    if (query.active !== undefined) qb.andWhere('r.active = :active', { active: query.active })
    const [restaurants, total] = await qb.getManyAndCount()
    return {
      items: await this.toDtos(restaurants),
      total,
      limit: query.limit,
      offset: query.offset,
    }
  }

  async detail(id: string): Promise<AdminRestaurantDto> {
    const restaurant = await this.dataSource.manager.findOne(Restaurant, {
      where: { id },
      relations: { city: true, owner: true },
    })
    if (!restaurant) throw FinanceErrors.restaurantNotFound()
    const [dto] = await this.toDtos([restaurant])
    return dto
  }

  /**
   * Alta (RN-31): el usuario RESTAURANT nace sin contraseña y recibe la invitación de la Fase 1;
   * el restaurante, con la comisión por defecto vigente en su ciudad (ADR-14) y sus tres servicios
   * inactivos. Todo en la transacción de la invitación.
   */
  async create(dto: CreateRestaurantDto, now = new Date()): Promise<AdminRestaurantDto> {
    if (!(await this.dataSource.manager.existsBy(City, { id: dto.cityId }))) {
      throw FinanceErrors.cityNotFound()
    }
    const { foodCommissionPct } = await this.settlements.defaultCommission(dto.cityId, now)
    let restaurantId = ''
    await this.users.inviteProvider(
      { email: dto.email, fullName: dto.ownerName ?? dto.name, role: 'RESTAURANT' },
      async (manager, user) => {
        const { identifiers } = await manager.insert(Restaurant, {
          ownerUserId: user.id,
          cityId: dto.cityId,
          name: dto.name,
          slug: await this.freeSlug(manager, dto.name),
          description: dto.description ?? '',
          publicSector: dto.publicSector,
          operationalAddress: dto.operationalAddress,
          latitude: dto.latitude.toFixed(6),
          longitude: dto.longitude.toFixed(6),
          serviceCommissionPct: foodCommissionPct,
        })
        restaurantId = identifiers[0].id as string
        await this.createInactiveServices(manager, restaurantId)
      },
    )
    return this.detail(restaurantId)
  }

  /**
   * La comisión nueva aplica solo a los pedidos futuros: cada pedido guarda la suya. Suspender no
   * cancela los pedidos en curso (D-20): se avisa a los superadmins con la lista.
   */
  async update(
    id: string,
    dto: UpdateAdminRestaurantDto,
    actorUserId: string | null = null,
  ): Promise<AdminRestaurantDto> {
    const manager = this.dataSource.manager
    if (!(await manager.existsBy(Restaurant, { id }))) throw FinanceErrors.restaurantNotFound()
    if (dto.serviceCommissionPct !== undefined) {
      await manager.update(
        Restaurant,
        { id },
        { serviceCommissionPct: dto.serviceCommissionPct.toFixed(2) },
      )
    }
    if (dto.active !== undefined) {
      // Condicional: de dos suspensiones simultáneas, solo una cambia la fila y avisa.
      const result = await manager.update(
        Restaurant,
        { id, active: !dto.active },
        {
          active: dto.active,
        },
      )
      if (!dto.active && result.affected === 1) {
        this.events.emit(RESTAURANT_EVENTS.suspended, new RestaurantSuspendedEvent(id, actorUserId))
      }
    }
    return this.detail(id)
  }

  private async freeSlug(manager: EntityManager, name: string): Promise<string> {
    const base = slugify(name)
    if (!(await manager.existsBy(Restaurant, { slug: base }))) return base
    return `${base.slice(0, 120)}-${randomBytes(3).toString('hex')}`
  }

  private async createInactiveServices(manager: EntityManager, restaurantId: string) {
    for (const mealService of MEAL_SERVICES) {
      const { identifiers } = await manager.insert(RestaurantMealService, {
        restaurantId,
        mealService,
        active: false,
      })
      await manager.insert(
        ServiceSchedule,
        DEFAULT_SCHEDULE.weekdays.map((weekday) => ({
          restaurantServiceId: identifiers[0].id as string,
          weekday,
          opensAt: DEFAULT_SCHEDULE.opensAt,
          closesAt: DEFAULT_SCHEDULE.closesAt,
        })),
      )
    }
  }

  private async toDtos(restaurants: Restaurant[]): Promise<AdminRestaurantDto[]> {
    const accounts = restaurants.length
      ? await this.dataSource.manager.find(PayoutAccount, {
          where: { restaurantId: In(restaurants.map((r) => r.id)), active: true },
        })
      : []
    const accountOf = new Map(accounts.map((account) => [account.restaurantId, account]))
    return restaurants.map((restaurant) => {
      const owner = restaurant.owner!
      const account = accountOf.get(restaurant.id)
      return {
        id: restaurant.id,
        name: restaurant.name,
        slug: restaurant.slug,
        city: { id: restaurant.city!.id, name: restaurant.city!.name },
        publicSector: restaurant.publicSector,
        operationalAddress: restaurant.operationalAddress,
        latitude: restaurant.latitude,
        longitude: restaurant.longitude,
        active: restaurant.active,
        serviceCommissionPct: restaurant.serviceCommissionPct,
        owner: { id: owner.id, name: owner.fullName, email: owner.email, active: owner.active },
        payoutAccount: account ? toPayoutAccountDto(account) : null,
        createdAt: restaurant.createdAt.toISOString(),
      }
    })
  }
}
