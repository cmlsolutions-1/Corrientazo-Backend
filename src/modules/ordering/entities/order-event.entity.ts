import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder, type OrderStatus } from './customer-order.entity.js'

export const ORDER_EVENT_TYPES = [
  'CREATED',
  'STATUS_CHANGED',
  'COURIER_ASSIGNED',
  'COURIER_UNASSIGNED',
  'ASSIGNMENT_ACCEPTED',
  'ASSIGNMENT_REJECTED',
  'NAVIGATION_STARTED',
  'PICKUP_VERIFIED',
  'DELIVERY_VERIFIED',
  'DELIVERY_FAILED',
  'DELIVERY_FAILURE_RESOLVED',
  'DELIVERY_REVIEWED',
  'PAYMENT_STATUS_CHANGED',
  'PAYOUT_AUTHORIZED',
  'PAYOUT_PAID',
] as const
export type OrderEventType = (typeof ORDER_EVENT_TYPES)[number]

/**
 * Trazabilidad del pedido (schema.sql §7, `order_event`; `history[]` del frontend). Solo
 * inserción: el trigger `trg_order_event_immutable` rechaza UPDATE y DELETE.
 */
@Entity({ name: 'order_event' })
@Check(
  'ck_order_event_type',
  `event_type IN (
    'CREATED', 'STATUS_CHANGED', 'COURIER_ASSIGNED', 'COURIER_UNASSIGNED',
    'ASSIGNMENT_ACCEPTED', 'ASSIGNMENT_REJECTED', 'NAVIGATION_STARTED', 'PICKUP_VERIFIED',
    'DELIVERY_VERIFIED', 'DELIVERY_FAILED', 'DELIVERY_FAILURE_RESOLVED', 'DELIVERY_REVIEWED',
    'PAYMENT_STATUS_CHANGED', 'PAYOUT_AUTHORIZED', 'PAYOUT_PAID')`,
)
@Check('ck_order_event_status_change', `event_type <> 'STATUS_CHANGED' OR to_status IS NOT NULL`)
@Index('ix_order_event_order', ['orderId', 'createdAt'])
@Index('ix_order_event_actor', ['actorUserId'], { where: 'actor_user_id IS NOT NULL' })
export class OrderEvent {
  /** `bigint GENERATED ALWAYS AS IDENTITY`; `pg` lo entrega como texto. */
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'ALWAYS',
    primaryKeyConstraintName: 'order_event_pkey',
  })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_event_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'varchar', length: 30 })
  eventType: OrderEventType

  @Column({ type: 'varchar', length: 15, nullable: true })
  fromStatus: OrderStatus | null

  @Column({ type: 'varchar', length: 15, nullable: true })
  toStatus: OrderStatus | null

  /** NULL = sistema. */
  @Column({ type: 'uuid', nullable: true })
  actorUserId: string | null

  @ManyToOne(() => AppUser)
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'order_event_actor_user_id_fkey' })
  actor?: AppUser | null

  @Column({ type: 'varchar', length: 500 })
  description: string

  // `'{}'::jsonb` en la BD; TypeORM lo lee sin el cast.
  @Column({ type: 'jsonb', default: () => "'{}'" })
  metadata: Record<string, unknown>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
