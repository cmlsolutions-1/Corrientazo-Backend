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
  UpdateDateColumn,
} from 'typeorm'
import { Courier } from '../../logistics/entities/courier.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'

/**
 * Cuenta vinculada donde un proveedor recibe su dinero (schema.sql §9, decisión 5;
 * `payoutAccount` del frontend). Los datos bancarios viven en Wompi (beneficiario de "Pagos a
 * terceros"): aquí solo la referencia y una descripción enmascarada. Una activa por proveedor; las
 * anteriores se conservan inactivas (las liquidaciones autorizadas las referencian).
 */
@Entity({ name: 'payout_account' })
@Check('ck_payout_account_owner', 'num_nonnulls(restaurant_id, courier_id) = 1')
@Check('ck_payout_account_label', 'char_length(btrim(beneficiary_label)) > 0')
@Check('ck_payout_account_masked', `destination_masked ~ '[•*]'`)
@Index('uq_payout_account_active_restaurant', ['restaurantId'], {
  unique: true,
  where: 'active AND restaurant_id IS NOT NULL',
})
@Index('uq_payout_account_active_courier', ['courierId'], {
  unique: true,
  where: 'active AND courier_id IS NOT NULL',
})
@Index('ix_payout_account_restaurant', ['restaurantId'], { where: 'restaurant_id IS NOT NULL' })
@Index('ix_payout_account_courier', ['courierId'], { where: 'courier_id IS NOT NULL' })
export class PayoutAccount {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'payout_account_pkey' })
  id: string

  @Column({ type: 'uuid', nullable: true })
  restaurantId: string | null

  @ManyToOne(() => Restaurant)
  @JoinColumn({
    name: 'restaurant_id',
    foreignKeyConstraintName: 'payout_account_restaurant_id_fkey',
  })
  restaurant?: Relation<Restaurant> | null

  @Column({ type: 'uuid', nullable: true })
  courierId: string | null

  @ManyToOne(() => Courier)
  @JoinColumn({ name: 'courier_id', foreignKeyConstraintName: 'payout_account_courier_id_fkey' })
  courier?: Relation<Courier> | null

  /** Nombre o referencia del beneficiario en Wompi. */
  @Column({ type: 'varchar', length: 120 })
  beneficiaryLabel: string

  /** P. ej. "Bancolombia ••••1234": nunca el número completo. */
  @Column({ type: 'varchar', length: 60 })
  destinationMasked: string

  @Column({ type: 'boolean', default: true })
  active: boolean

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** También lo mantiene el trigger `trg_payout_account_updated_at`. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date
}
