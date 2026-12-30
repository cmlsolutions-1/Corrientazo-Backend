import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { DomainException } from '../../../common/errors/domain.exception.js'
import {
  MEAL_SERVICES,
  type MealService,
  RestaurantMealService,
} from '../../restaurants/entities/restaurant-meal-service.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { RestaurantOwnershipService } from '../../restaurants/restaurant-ownership.service.js'
import { CatalogErrors } from '../catalog.errors.js'
import type {
  CreateCustomMenuOptionDto,
  CustomMenuOptionDto,
  MenuOptionGroupDto,
  PublicCustomMenuGroupDto,
  UpdateCustomMenuOptionDto,
} from '../dto/custom-menu.dto.js'
import { CustomMenuOption } from '../entities/custom-menu-option.entity.js'
import { MenuOptionGroup } from '../entities/menu-option-group.entity.js'

const REQUIRED_MESSAGES = {
  optionGroupId: 'Elige un grupo del menú.',
  name: 'Ingresa el nombre de la opción.',
  price: 'Ingresa el precio.',
} as const

const serviceOrder = (mealService: MealService) => MEAL_SERVICES.indexOf(mealService)

const groupDto = (group: MenuOptionGroup): MenuOptionGroupDto => ({
  id: group.id,
  mealService: group.mealService,
  name: group.name,
  sortOrder: group.sortOrder,
})

@Injectable()
export class CustomMenuService {
  constructor(
    @InjectRepository(MenuOptionGroup) private readonly groups: Repository<MenuOptionGroup>,
    @InjectRepository(CustomMenuOption) private readonly options: Repository<CustomMenuOption>,
    @InjectRepository(Restaurant) private readonly restaurants: Repository<Restaurant>,
    private readonly ownership: RestaurantOwnershipService,
  ) {}

  /** Grupos del menú al gusto, en el orden del frontend (desayuno, almuerzo, cena; sort_order). */
  async listGroups(mealService?: MealService): Promise<MenuOptionGroupDto[]> {
    const rows = await this.groups.find({ where: mealService ? { mealService } : {} })
    return rows
      .sort(
        (a, b) =>
          serviceOrder(a.mealService) - serviceOrder(b.mealService) || a.sortOrder - b.sortOrder,
      )
      .map(groupDto)
  }

  /**
   * Opciones activas de un restaurante visible, agrupadas como en `CustomMealBuilder` del
   * frontend: servicio, grupo (`sort_order`) y, dentro del grupo, por nombre (no hay una columna
   * de orden por opción; es el mismo orden del carrito). 404 si el restaurante no existe, está
   * suspendido o su ciudad no está activa. Solo de los servicios que el restaurante tiene activos
   * (D-29): un servicio inactivo devuelve una lista vacía. El horario lo sigue evaluando la
   * cotización.
   */
  async listPublic(
    restaurantId: string,
    mealService?: MealService,
  ): Promise<PublicCustomMenuGroupDto[]> {
    const visible = await this.restaurants
      .createQueryBuilder('r')
      .innerJoin('r.city', 'c')
      .where('r.id = :restaurantId AND r.active = true AND c.active = true', { restaurantId })
      .getExists()
    if (!visible) throw CatalogErrors.restaurantNotFound()
    const rows = await this.options
      .createQueryBuilder('o')
      .innerJoinAndSelect('o.optionGroup', 'g')
      .innerJoin(
        RestaurantMealService,
        'rs',
        'rs.restaurant_id = o.restaurant_id AND rs.meal_service = g.meal_service AND rs.active',
      )
      .where('o.restaurantId = :restaurantId AND o.active = true', { restaurantId })
      .andWhere(mealService ? 'g.mealService = :mealService' : 'TRUE', { mealService })
      .orderBy('g.sortOrder', 'ASC')
      .addOrderBy('o.name', 'ASC')
      .addOrderBy('o.id', 'ASC')
      .getMany()
    rows.sort(
      (a, b) => serviceOrder(a.optionGroup!.mealService) - serviceOrder(b.optionGroup!.mealService),
    )
    const groups = new Map<number, PublicCustomMenuGroupDto>()
    for (const row of rows) {
      const group = row.optionGroup!
      const entry = groups.get(group.id) ?? { group: groupDto(group), options: [] }
      entry.options.push({
        id: row.id,
        name: row.name,
        description: row.description,
        price: row.price.toString(),
      })
      groups.set(group.id, entry)
    }
    return [...groups.values()]
  }

  async listOwn(ownerUserId: string, mealService?: MealService): Promise<CustomMenuOptionDto[]> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const rows = await this.options.find({
      where: { restaurantId, ...(mealService ? { optionGroup: { mealService } } : {}) },
      relations: { optionGroup: true },
    })
    return rows
      .sort(
        (a, b) =>
          serviceOrder(a.optionGroup!.mealService) - serviceOrder(b.optionGroup!.mealService) ||
          a.optionGroup!.sortOrder - b.optionGroup!.sortOrder ||
          a.name.localeCompare(b.name, 'es'),
      )
      .map((row) => this.toDto(row))
  }

  async findOwn(ownerUserId: string, id: string): Promise<CustomMenuOptionDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    const option = await this.options.findOne({
      where: { id, restaurantId },
      relations: { optionGroup: true },
    })
    if (!option) throw CatalogErrors.customOptionNotFound()
    return this.toDto(option)
  }

  async create(ownerUserId: string, dto: CreateCustomMenuOptionDto): Promise<CustomMenuOptionDto> {
    const missing = (['optionGroupId', 'name', 'price'] as const)
      .filter((field) => dto[field] === undefined)
      .map((field) => ({ field, messages: [REQUIRED_MESSAGES[field]] }))
    if (missing.length) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Los datos enviados no son válidos.',
        HttpStatus.BAD_REQUEST,
        missing,
      )
    }
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    await this.assertGroupExists(dto.optionGroupId!)
    const inserted = await this.options.insert({
      restaurantId,
      optionGroupId: dto.optionGroupId!,
      name: dto.name!,
      description: dto.description ?? '',
      price: BigInt(dto.price!),
      active: dto.active ?? true,
    })
    return this.findOwn(ownerUserId, (inserted.identifiers[0] as { id: string }).id)
  }

  async update(
    ownerUserId: string,
    id: string,
    dto: UpdateCustomMenuOptionDto,
  ): Promise<CustomMenuOptionDto> {
    const restaurantId = await this.ownership.restaurantIdOf(ownerUserId)
    if (dto.optionGroupId !== undefined) await this.assertGroupExists(dto.optionGroupId)
    const changes: Partial<CustomMenuOption> = {}
    if (dto.optionGroupId !== undefined) changes.optionGroupId = dto.optionGroupId
    if (dto.name !== undefined) changes.name = dto.name
    if (dto.description !== undefined) changes.description = dto.description
    if (dto.price !== undefined) changes.price = BigInt(dto.price)
    if (dto.active !== undefined) changes.active = dto.active
    // Un solo UPDATE filtrado por restaurante: atómico y sin tocar opciones de otro.
    const result = Object.keys(changes).length
      ? await this.options.update({ id, restaurantId }, changes)
      : { affected: (await this.options.existsBy({ id, restaurantId })) ? 1 : 0 }
    if (!result.affected) throw CatalogErrors.customOptionNotFound()
    return this.findOwn(ownerUserId, id)
  }

  private async assertGroupExists(optionGroupId: number): Promise<void> {
    if (!(await this.groups.existsBy({ id: optionGroupId }))) {
      throw CatalogErrors.invalidOptionGroup()
    }
  }

  private toDto(option: CustomMenuOption): CustomMenuOptionDto {
    return {
      id: option.id,
      optionGroup: groupDto(option.optionGroup!),
      name: option.name,
      description: option.description,
      price: option.price.toString(),
      active: option.active,
    }
  }
}
