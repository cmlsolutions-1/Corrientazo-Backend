import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { CustomMenuOption } from '../../catalog/entities/custom-menu-option.entity.js'
import { OrderItem } from './order-item.entity.js'

/** Opción elegida de una comida al gusto, copiada al confirmar (schema.sql §7). */
@Entity({ name: 'order_item_option' })
@Check('ck_order_item_option_price', 'price > 0')
@Index('ix_order_item_option_item', ['orderItemId'])
@Index('ix_order_item_option_option', ['customMenuOptionId'], {
  where: 'custom_menu_option_id IS NOT NULL',
})
export class OrderItemOption {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'order_item_option_pkey' })
  id: string

  @Column({ type: 'uuid' })
  orderItemId: string

  @ManyToOne(() => OrderItem, (item) => item.options, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'order_item_id',
    foreignKeyConstraintName: 'order_item_option_order_item_id_fkey',
  })
  orderItem?: Relation<OrderItem>

  /** NULL si la opción se borró después: la copia del nombre y el precio se conserva. */
  @Column({ type: 'uuid', nullable: true })
  customMenuOptionId: string | null

  @ManyToOne(() => CustomMenuOption, { onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'custom_menu_option_id',
    foreignKeyConstraintName: 'order_item_option_custom_menu_option_id_fkey',
  })
  option?: CustomMenuOption | null

  @Column({ type: 'varchar', length: 40 })
  groupName: string

  @Column({ type: 'varchar', length: 120 })
  optionName: string

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  price: bigint
}
