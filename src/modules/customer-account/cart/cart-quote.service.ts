import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { EntityManager, Repository } from 'typeorm'
import { DistanceService } from '../../../common/geo/distance.service.js'
import { DeliveryFeeService } from '../../finance/delivery-fee.service.js'
import { type CurrentPlatformPromotion, type Settlement, settle } from '../../finance/settlement.js'
import { SettlementService } from '../../finance/settlement.service.js'
import type { RankedCandidate } from '../../logistics/dispatch/dispatch-ranking.js'
import { DispatchService } from '../../logistics/dispatch/dispatch.service.js'
import { AvailabilityService } from '../../restaurants/availability/availability.service.js'
import { CustomerAccountErrors } from '../customer-account.errors.js'
import type {
  CartQuoteDto,
  CartQuoteQueryDto,
  DeliveryMode,
  QuoteGroupDto,
} from '../dto/cart.dto.js'
import { CustomerAddress } from '../entities/customer-address.entity.js'
import type { LineRestaurant } from './cart-lines.js'
import { CartService, type EvaluatedLine } from './cart.service.js'
import { type Blocker, GLOBAL_BLOCKERS, groupBlockers, primaryBlocker } from './quote-rules.js'

/** Distancia con dos decimales: la precisión con la que la guardará el pedido (numeric(5,2)). */
const roundKm = (km: number) => Math.round(km * 100) / 100

/** Un restaurante del carrito, cotizado. Lo usan la vista previa y el checkout. */
export interface PreparedGroup {
  restaurant: LineRestaurant
  lines: EvaluatedLine[]
  /** Solo las líneas disponibles, a precio vigente. */
  subtotal: bigint
  distanceKm: number | null
  /** null = sin tarifa (sin ubicación o fuera de cobertura). */
  fee: bigint | null
  availability: { ok: boolean; message: string }
  /**
   * El primer candidato de `DispatchService` (RN-13); null = no hay domiciliario (RN-06). En el
   * checkout queda bloqueado hasta el commit y es el que se asigna.
   */
  courier: RankedCandidate | null
  blockers: Blocker[]
  /** Comisiones, descuentos de Corrientazo y total (con domicilio 0 si aún no hay tarifa). */
  settlement: Settlement
}

export interface PreparedQuote {
  mode: DeliveryMode
  requestedAt: Date
  address: (CustomerAddress & { city: NonNullable<CustomerAddress['city']> }) | null
  lines: EvaluatedLine[]
  groups: PreparedGroup[]
  blockers: Blocker[]
}

/**
 * Vista previa del checkout por restaurante (`groups` y `explainWhyCheckoutIsBlocked` del
 * frontend): subtotal a precio vigente, distancia (D-3: línea recta), tarifa por tramos,
 * disponibilidad en el momento pedido, comisiones y descuentos de Corrientazo, y motivos de
 * bloqueo. El checkout revalida con `prepare`, así que el total cotizado es el del pedido. La
 * comisión de domicilio es la del primer domiciliario candidato (sin candidato, la regla por
 * defecto), como `checkout-experience.tsx`.
 */
@Injectable()
export class CartQuoteService {
  constructor(
    @InjectRepository(CustomerAddress) private readonly addresses: Repository<CustomerAddress>,
    private readonly cart: CartService,
    private readonly availability: AvailabilityService,
    private readonly distance: DistanceService,
    private readonly fees: DeliveryFeeService,
    private readonly settlements: SettlementService,
    private readonly dispatch: DispatchService,
  ) {}

  async quote(userId: string, query: CartQuoteQueryDto, now = new Date()): Promise<CartQuoteDto> {
    const prepared = await this.prepare(userId, query, now)
    const sum = (pick: (group: PreparedGroup) => bigint) =>
      prepared.groups.reduce((total, group) => total + pick(group), 0n)
    const foodSubtotal = sum((group) => group.subtotal)
    const deliveryTotal = sum((group) => group.fee ?? 0n)
    const foodDiscount = sum((group) => group.settlement.discount.food.amount)
    const deliveryDiscount = sum((group) => group.settlement.discount.delivery.amount)
    const { address } = prepared
    return {
      mode: prepared.mode,
      requestedFor: prepared.requestedAt.toISOString(),
      address: address
        ? { id: address.id, label: address.label, cityName: address.city.name }
        : null,
      groups: prepared.groups.map(toGroupDto),
      foodSubtotal: foodSubtotal.toString(),
      deliveryTotal: deliveryTotal.toString(),
      foodDiscount: foodDiscount.toString(),
      deliveryDiscount: deliveryDiscount.toString(),
      total: (foodSubtotal + deliveryTotal - foodDiscount - deliveryDiscount).toString(),
      readyToConfirm: prepared.blockers.length === 0,
      blocker: primaryBlocker(prepared.blockers),
      blockers: prepared.blockers,
    }
  }

  /**
   * Evalúa el carrito con las reglas de la cotización. Con `manager`, lee el carrito dentro de la
   * transacción del checkout y bloquea
   * los domiciliarios candidatos (`DispatchService`) hasta el commit. Precios, promociones y comisiones: los de `now` (D-10); la
   * disponibilidad: la del momento pedido.
   */
  async prepare(
    userId: string,
    query: CartQuoteQueryDto,
    now: Date,
    manager?: EntityManager,
  ): Promise<PreparedQuote> {
    const mode = query.mode ?? 'ASAP'
    if (mode === 'SCHEDULED' && !query.requestedFor) {
      throw CustomerAccountErrors.validation([
        { field: 'requestedFor', messages: ['Selecciona la fecha y la hora de la entrega.'] },
      ])
    }
    if (mode === 'ASAP' && query.requestedFor) {
      throw CustomerAccountErrors.validation([
        { field: 'requestedFor', messages: ['Solo se envía al programar (mode=SCHEDULED).'] },
      ])
    }
    const scheduled = mode === 'SCHEDULED'
    const requestedAt = scheduled ? new Date(query.requestedFor!) : now

    const address = query.addressId
      ? await (manager?.getRepository(CustomerAddress) ?? this.addresses).findOne({
          where: { id: query.addressId, userId },
          relations: { city: true },
        })
      : null
    if (query.addressId && !address) throw CustomerAccountErrors.addressNotFound()

    const [lines, promotions] = await Promise.all([
      this.cart.evaluate(userId, now, manager),
      this.settlements.currentPromotions(now),
    ])
    const groups: PreparedGroup[] = []
    for (const group of groupByRestaurant(lines)) {
      groups.push(
        await this.prepareGroup(
          group,
          address,
          promotions,
          { scheduled, requestedAt, now },
          manager,
        ),
      )
    }

    const blockers: Blocker[] = [
      ...(address ? [] : [GLOBAL_BLOCKERS.ADDRESS_REQUIRED]),
      ...(lines.length ? [] : [GLOBAL_BLOCKERS.CART_EMPTY]),
      ...groups.flatMap((group) => group.blockers),
    ]
    return {
      mode,
      requestedAt,
      address: address as PreparedQuote['address'],
      lines,
      groups,
      blockers,
    }
  }

  private async prepareGroup(
    lines: EvaluatedLine[],
    address: CustomerAddress | null,
    promotions: readonly CurrentPlatformPromotion[],
    when: { scheduled: boolean; requestedAt: Date; now: Date },
    manager?: EntityManager,
  ): Promise<PreparedGroup> {
    const restaurant = lines[0].restaurant
    const available = lines.filter((line) => line.evaluation.issue === null)
    const subtotal = available.reduce((sum, line) => sum + BigInt(line.dto.lineTotal), 0n)

    const hasLocation = address ? address.latitude !== null : null
    const distanceKm =
      address && hasLocation
        ? roundKm(
            await this.distance.distanceKm(
              { latitude: Number(restaurant.latitude), longitude: Number(restaurant.longitude) },
              { latitude: Number(address.latitude), longitude: Number(address.longitude) },
            ),
          )
        : null
    const fee = distanceKm === null ? null : await this.fees.feeFor(restaurant.cityId, distanceKm)
    const [courier] = await this.dispatch.candidates(restaurant, {
      manager,
      lock: Boolean(manager),
    })
    const [availability, defaultDeliveryCommissionPct] = await Promise.all([
      this.availability.check(
        restaurant.id,
        lines.map((line) => line.evaluation.mealService),
        when.requestedAt,
      ),
      this.settlements.defaultDeliveryCommissionPct(restaurant.cityId, when.now),
    ])

    return {
      restaurant,
      lines,
      subtotal,
      distanceKm,
      fee,
      availability: { ok: availability.ok, message: availability.message },
      courier: courier ?? null,
      // Como el frontend (`fee || 0`): sin tarifa, el descuento de domicilio se calcula sobre 0.
      settlement: settle({
        foodSubtotal: subtotal,
        deliveryFee: fee ?? 0n,
        foodCommissionPct: restaurant.serviceCommissionPct,
        deliveryCommissionPct: courier?.serviceCommissionPct ?? defaultDeliveryCommissionPct,
        promotions,
      }),
      blockers: groupBlockers({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        restaurantOpen: restaurant.active && restaurant.city.active,
        sameCity: address ? address.cityId === restaurant.cityId : null,
        scheduled: when.scheduled,
        requestedAt: when.requestedAt,
        now: when.now,
        minNoticeMinutes: restaurant.minNoticeMinutes,
        maxScheduleDays: restaurant.maxScheduleDays,
        availability,
        hasLocation,
        fee,
        hasCourier: Boolean(courier),
        hasUnavailableItems: available.length !== lines.length,
      }),
    }
  }
}

function toGroupDto(group: PreparedGroup): QuoteGroupDto {
  const { discount } = group.settlement
  return {
    restaurant: group.lines[0].dto.restaurant,
    items: group.lines.map((line) => line.dto),
    subtotal: group.subtotal.toString(),
    distanceKm: group.distanceKm,
    deliveryFee: group.fee === null ? null : group.fee.toString(),
    foodDiscount: discount.food.amount.toString(),
    deliveryDiscount: discount.delivery.amount.toString(),
    platformPromotionNames: discount.names,
    total: (group.subtotal + (group.fee ?? 0n) - discount.total).toString(),
    availability: group.availability,
    courierAvailable: group.courier !== null,
    blockers: group.blockers,
  }
}

/** Agrupa por restaurante, en el orden en que aparecen en el carrito. */
function groupByRestaurant(lines: readonly EvaluatedLine[]): EvaluatedLine[][] {
  const groups = new Map<string, EvaluatedLine[]>()
  for (const line of lines) {
    const group = groups.get(line.restaurant.id) ?? []
    group.push(line)
    groups.set(line.restaurant.id, group)
  }
  return [...groups.values()]
}
