import {
  CreateDateColumn,
  Column,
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
 * El domiciliario tocó "Llamar al cliente" (Fase 11, bloque B). Solo inserción
 * (`trg_delivery_call_attempt_immutable`): el bloque C la usará como intento de contacto antes de
 * reportar que el cliente no aparece. No registra si la llamada se contestó.
 */
@Entity({ name: 'delivery_call_attempt' })
@Index('ix_delivery_call_attempt_order', ['orderId', 'attemptedAt'])
export class DeliveryCallAttempt {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'delivery_call_attempt_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => Delivery)
  @JoinColumn({
    name: 'order_id',
    referencedColumnName: 'orderId',
    foreignKeyConstraintName: 'delivery_call_attempt_order_id_fkey',
  })
  delivery?: Relation<Delivery>

  @Column({ type: 'uuid' })
  courierId: string

  @ManyToOne(() => Courier)
  @JoinColumn({
    name: 'courier_id',
    foreignKeyConstraintName: 'delivery_call_attempt_courier_id_fkey',
  })
  courier?: Relation<Courier>

  @CreateDateColumn({ type: 'timestamptz' })
  attemptedAt: Date
}
