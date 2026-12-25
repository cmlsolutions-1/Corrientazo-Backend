import {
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
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'

/** Aviso interno del centro de actividad (schema.sql §11). Solo cambia `read_at`. */
@Entity({ name: 'notification' })
// `created_at DESC` en la BD (la migración NotificationsTriggers lo recrea así).
@Index('ix_notification_user', ['userId', 'createdAt'])
@Index('ix_notification_unread', ['userId'], { where: 'read_at IS NULL' })
@Index('ix_notification_order', ['orderId'], { where: 'order_id IS NOT NULL' })
export class Notification {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'notification_pkey' })
  id: string

  @Column({ type: 'uuid' })
  userId: string

  @ManyToOne(() => AppUser, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'notification_user_id_fkey' })
  user?: Relation<AppUser>

  /** Pedido relacionado (para abrir el detalle). */
  @Column({ type: 'uuid', nullable: true })
  orderId: string | null

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'notification_order_id_fkey' })
  order?: Relation<CustomerOrder> | null

  @Column({ type: 'varchar', length: 500 })
  message: string

  @Column({ type: 'timestamptz', nullable: true })
  readAt: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
