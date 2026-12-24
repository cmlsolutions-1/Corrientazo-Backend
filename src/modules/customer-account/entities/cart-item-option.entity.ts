import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm'
import { CustomMenuOption } from '../../catalog/entities/custom-menu-option.entity.js'
import { CartItem } from './cart-item.entity.js'

/** Opciones elegidas de una comida al gusto (schema.sql §5, `cart_item_option`). */
@Entity({ name: 'cart_item_option' })
@Index('ix_cart_item_option_option', ['customMenuOptionId'])
export class CartItemOption {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_cart_item_option' })
  cartItemId: string

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_cart_item_option' })
  customMenuOptionId: string

  @ManyToOne(() => CartItem, (item) => item.options, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'cart_item_id',
    foreignKeyConstraintName: 'cart_item_option_cart_item_id_fkey',
  })
  cartItem?: Relation<CartItem>

  @ManyToOne(() => CustomMenuOption, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'custom_menu_option_id',
    foreignKeyConstraintName: 'cart_item_option_custom_menu_option_id_fkey',
  })
  option?: CustomMenuOption
}
