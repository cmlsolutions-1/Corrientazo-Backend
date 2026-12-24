import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { moneyTransformer } from '../../../database/transformers/money.transformer.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import { MenuOptionGroup } from './menu-option-group.entity.js'

/** Opción del "menú al gusto" de un restaurante (schema.sql §4, `custom_menu_option`). */
@Entity({ name: 'custom_menu_option' })
@Check('ck_custom_menu_option_name', 'char_length(btrim(name)) > 0')
@Check('ck_custom_menu_option_price', 'price > 0')
@Index('ix_custom_menu_option_restaurant', ['restaurantId', 'optionGroupId'], { where: 'active' })
@Index('ix_custom_menu_option_group', ['optionGroupId'])
export class CustomMenuOption {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'custom_menu_option_pkey' })
  id: string

  @Column({ type: 'uuid' })
  restaurantId: string

  @ManyToOne(() => Restaurant)
  @JoinColumn({
    name: 'restaurant_id',
    foreignKeyConstraintName: 'custom_menu_option_restaurant_id_fkey',
  })
  restaurant?: Restaurant

  @Column({ type: 'smallint' })
  optionGroupId: number

  @ManyToOne(() => MenuOptionGroup)
  @JoinColumn({
    name: 'option_group_id',
    foreignKeyConstraintName: 'custom_menu_option_option_group_id_fkey',
  })
  optionGroup?: MenuOptionGroup

  @Column({ type: 'varchar', length: 120 })
  name: string

  @Column({ type: 'varchar', length: 500, default: '' })
  description: string

  @Column({ type: 'numeric', precision: 12, scale: 0, transformer: moneyTransformer })
  price: bigint

  @Column({ type: 'boolean', default: true })
  active: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_custom_menu_option_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
