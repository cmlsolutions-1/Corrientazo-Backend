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
import { Courier } from './courier.entity.js'
import { Delivery } from './delivery.entity.js'

/**
 * Un domiciliario rechazó la asignación de un pedido antes de aceptarla (D-5, decidido el
 * 2026-12-30). Solo inserción (`trg_delivery_assignment_rejection_immutable`): es la constancia de
 * quién, cuándo y por qué, y la lista de excluidos de la reasignación automática de ese pedido.
 */
@Entity({ name: 'delivery_assignment_rejection' })
@Check('ck_delivery_assignment_rejection_reason', 'char_length(btrim(reason)) >= 3')
@Index('ix_delivery_assignment_rejection_order', ['orderId', 'rejectedAt'])
// `rejected_at DESC` en la BD (la migración AssignmentRejectionTriggers lo recrea así).
@Index('ix_delivery_assignment_rejection_courier', ['courierId', 'rejectedAt'])
export class DeliveryAssignmentRejection {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'delivery_assignment_rejection_pkey',
  })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => Delivery)
  @JoinColumn({
    name: 'order_id',
    referencedColumnName: 'orderId',
    foreignKeyConstraintName: 'delivery_assignment_rejection_order_id_fkey',
  })
  delivery?: Relation<Delivery>

  @Column({ type: 'uuid' })
  courierId: string

  @ManyToOne(() => Courier)
  @JoinColumn({
    name: 'courier_id',
    foreignKeyConstraintName: 'delivery_assignment_rejection_courier_id_fkey',
  })
  courier?: Relation<Courier>

  @Column({ type: 'varchar', length: 300 })
  reason: string

  @CreateDateColumn({ type: 'timestamptz' })
  rejectedAt: Date
}
