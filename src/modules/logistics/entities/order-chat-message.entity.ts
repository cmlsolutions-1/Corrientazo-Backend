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
import { CustomerOrder } from '../../ordering/entities/customer-order.entity.js'

export const CHAT_AUTHOR_ROLES = ['CUSTOMER', 'COURIER'] as const
export type ChatAuthorRole = (typeof CHAT_AUTHOR_ROLES)[number]

/**
 * Un mensaje del chat del pedido entre el cliente y el domiciliario asignado (Fase 11, bloque B).
 * Solo inserción (`trg_order_chat_message_immutable`); lo leído va en `order_chat_read`. El id es
 * un bigint creciente: sirve de cursor (`?after=`) para el sondeo.
 */
@Entity({ name: 'order_chat_message' })
@Check('ck_order_chat_message_role', `author_role IN ('CUSTOMER', 'COURIER')`)
@Check('ck_order_chat_message_body', 'char_length(btrim(body)) >= 1')
@Index('ix_order_chat_message_order', ['orderId', 'id'])
export class OrderChatMessage {
  @PrimaryGeneratedColumn('increment', {
    type: 'bigint',
    primaryKeyConstraintName: 'order_chat_message_pkey',
  })
  id: string

  @Column({ type: 'uuid' })
  orderId: string

  @ManyToOne(() => CustomerOrder)
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_chat_message_order_id_fkey' })
  order?: Relation<CustomerOrder>

  @Column({ type: 'uuid' })
  authorUserId: string

  @ManyToOne(() => AppUser)
  @JoinColumn({
    name: 'author_user_id',
    foreignKeyConstraintName: 'order_chat_message_author_user_id_fkey',
  })
  author?: Relation<AppUser>

  @Column({ type: 'varchar', length: 20 })
  authorRole: ChatAuthorRole

  /** Código del mensaje rápido (`QUICK_REPLIES`), o NULL si es texto libre. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  quickReply: string | null

  /** Texto mostrado: el del mensaje rápido o el escrito (máximo 500). */
  @Column({ type: 'varchar', length: 500 })
  body: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date
}
