import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm'
import { AppUser } from '../../identity/entities/app-user.entity.js'
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'

/**
 * Hasta qué mensaje leyó cada participante el chat de un pedido (no leídos = mensajes del otro
 * con id mayor). Se actualiza con `GREATEST`: nunca retrocede.
 */
@Entity({ name: 'order_chat_read' })
export class OrderChatRead {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'order_chat_read_pkey' })
  orderId: string

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_chat_read_order_id_fkey' })
  order?: CustomerOrder

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'order_chat_read_pkey' })
  userId: string

  @ManyToOne(() => AppUser)
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'order_chat_read_user_id_fkey' })
  user?: AppUser

  @Column({ type: 'bigint' })
  lastReadMessageId: string

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
