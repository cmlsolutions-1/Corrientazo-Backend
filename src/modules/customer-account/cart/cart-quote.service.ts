import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { DistanceService } from '../../../common/geo/distance.service.js'
import { DeliveryFeeService } from '../../finance/delivery-fee.service.js'
import { AvailabilityService } from '../../restaurants/availability/availability.service.js'
import { CustomerAccountErrors } from '../customer-account.errors.js'
import type { CartQuoteDto, CartQuoteQueryDto, QuoteGroupDto } from '../dto/cart.dto.js'
import { CustomerAddress } from '../entities/customer-address.entity.js'
import { CartService, type EvaluatedLine } from './cart.service.js'
import { type Blocker, GLOBAL_BLOCKERS, groupBlockers, primaryBlocker } from './quote-rules.js'

/** Distancia con dos decimales: la precisión con la que la guardará el pedido (numeric(5,2)). */
const roundKm = (km: number) => Math.round(km * 100) / 100

/**
 * Vista previa del checkout por restaurante (`groups` y `explainWhyCheckoutIsBlocked` del
 * frontend): subtotal a precio vigente, distancia (D-3: línea recta), tarifa por tramos,
 * disponibilidad en el momento pedido y motivos de bloqueo. No incluye el domiciliario disponible
 * (Fase 6) ni las comisiones y promociones de plataforma (Fase 5).
 */
@Injectable()
export class CartQuoteService {
  constructor(
    @InjectRepository(CustomerAddress) private readonly addresses: Repository<CustomerAddress>,
    private readonly cart: CartService,
    private readonly availability: AvailabilityService,
    private readonly distance: DistanceService,
    private readonly fees: DeliveryFeeService,
  ) {}

  async quote(userId: string, query: CartQuoteQueryDto, now = new Date()): Promise<CartQuoteDto> {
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
      ? await this.addresses.findOne({
          where: { id: query.addressId, userId },
          relations: { city: true },
        })
      : null
    if (query.addressId && !address) throw CustomerAccountErrors.addressNotFound()

    // Precios y estado de las líneas: los de hoy. La disponibilidad: en el momento pedido.
    const lines = await this.cart.evaluate(userId, now)
    const groups = await Promise.all(
      groupByRestaurant(lines).map((group) =>
        this.quoteGroup(group, address, { scheduled, requestedAt, now }),
      ),
    )

    const blockers: Blocker[] = [
      ...(address ? [] : [GLOBAL_BLOCKERS.ADDRESS_REQUIRED]),
      ...(lines.length ? [] : [GLOBAL_BLOCKERS.CART_EMPTY]),
      ...groups.flatMap((group) => group.blockers),
    ]
    const foodSubtotal = groups.reduce((sum, group) => sum + BigInt(group.subtotal), 0n)
    const deliveryTotal = groups.reduce((sum, group) => sum + BigInt(group.deliveryFee ?? 0), 0n)
    return {
      mode,
      requestedFor: requestedAt.toISOString(),
      address: address
        ? { id: address.id, label: address.label, cityName: address.city!.name }
        : null,
      groups,
      foodSubtotal: foodSubtotal.toString(),
      deliveryTotal: deliveryTotal.toString(),
      total: (foodSubtotal + deliveryTotal).toString(),
      readyToConfirm: blockers.length === 0,
      blocker: primaryBlocker(blockers),
      blockers,
    }
  }

  private async quoteGroup(
    lines: EvaluatedLine[],
    address: CustomerAddress | null,
    when: { scheduled: boolean; requestedAt: Date; now: Date },
  ): Promise<QuoteGroupDto> {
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
    const availability = await this.availability.check(
      restaurant.id,
      lines.map((line) => line.evaluation.mealService),
      when.requestedAt,
    )

    return {
      restaurant: lines[0].dto.restaurant,
      items: lines.map((line) => line.dto),
      subtotal: subtotal.toString(),
      distanceKm,
      deliveryFee: fee === null ? null : fee.toString(),
      availability: { ok: availability.ok, message: availability.message },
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
        hasUnavailableItems: available.length !== lines.length,
      }),
    }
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
