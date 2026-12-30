import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import { DistanceService } from '../../../common/geo/distance.service.js'
import { ACTIVE_ORDER_STATUSES } from '../../ordering/entities/customer-order.entity.js'
import { type RankedCandidate, rankCandidates } from './dispatch-ranking.js'

/** El restaurante desde el que se despacha. */
export interface DispatchOrigin {
  cityId: string
  latitude: string
  longitude: string
}

interface CandidateRow {
  id: string
  service_commission_pct: string
  current_latitude: string | null
  current_longitude: string | null
}

/**
 * Asignación automática (RN-13, `courierCandidates` del frontend): domiciliarios de la ciudad del
 * restaurante, disponibles, sin novedad abierta y con la cuenta activa, ordenados por
 * `distancia + 1,5 × carga activa`.
 *
 * Concurrencia: con `lock`, los candidatos se bloquean `FOR UPDATE` (en orden de id, para no
 * cruzar bloqueos) hasta el commit del checkout. Así dos checkouts simultáneos de la misma ciudad
 * se serializan y el segundo ve la carga que dejó el primero; un domiciliario tampoco puede
 * desconectarse a mitad de la asignación. No se usa `SKIP LOCKED` (schema §3.5): un domiciliario
 * puede llevar varios pedidos, y saltarse al que está bloqueado dejaría sin candidato al segundo
 * checkout aunque el domiciliario siga disponible.
 */
@Injectable()
export class DispatchService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly distance: DistanceService,
  ) {}

  async candidates(
    origin: DispatchOrigin,
    /** `exclude`: domiciliarios que no se consideran (D-5: los que ya rechazaron el pedido). */
    options: { manager?: EntityManager; lock?: boolean; exclude?: readonly string[] } = {},
  ): Promise<RankedCandidate[]> {
    const manager = options.manager ?? this.dataSource.manager
    const rows = await manager.query<CandidateRow[]>(
      `SELECT c.id, c.service_commission_pct, c.current_latitude, c.current_longitude
       FROM courier c
       JOIN app_user u ON u.id = c.user_id
       WHERE c.city_id = $1 AND c.available AND u.active
         AND NOT EXISTS (SELECT 1 FROM courier_incident i
                         WHERE i.courier_id = c.id AND i.resolved_at IS NULL)
         AND NOT (c.id = ANY($2::uuid[]))
       ORDER BY c.id
       ${options.lock ? 'FOR UPDATE OF c' : ''}`,
      [origin.cityId, [...(options.exclude ?? [])]],
    )
    if (!rows.length) return []
    const loads = await activeLoads(
      manager,
      rows.map((row) => row.id),
    )
    const restaurant = { latitude: Number(origin.latitude), longitude: Number(origin.longitude) }
    const facts = await Promise.all(
      rows.map(async (row) => ({
        courierId: row.id,
        serviceCommissionPct: row.service_commission_pct,
        distanceKm:
          row.current_latitude === null || row.current_longitude === null
            ? null
            : await this.distance.distanceKm(
                {
                  latitude: Number(row.current_latitude),
                  longitude: Number(row.current_longitude),
                },
                restaurant,
              ),
        load: loads.get(row.id) ?? 0,
      })),
    )
    return rankCandidates(facts)
  }
}

/** Pedidos activos por domiciliario (`activeDeliveryStatuses` del frontend). */
export async function activeLoads(
  manager: EntityManager,
  courierIds: readonly string[],
): Promise<Map<string, number>> {
  if (!courierIds.length) return new Map()
  const rows = await manager.query<Array<{ courier_id: string; load: number }>>(
    `SELECT d.courier_id, count(*)::int AS load
     FROM delivery d JOIN customer_order o ON o.id = d.order_id
     WHERE d.courier_id = ANY($1::uuid[]) AND o.status = ANY($2::text[])
     GROUP BY d.courier_id`,
    [courierIds, [...ACTIVE_ORDER_STATUSES]],
  )
  return new Map(rows.map((row) => [row.courier_id, row.load]))
}
