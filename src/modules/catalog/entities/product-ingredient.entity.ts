import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm'
import { Product } from './product.entity.js'

/** "Qué incluye": lista ordenada (schema.sql §4, `product_ingredient`). */
@Entity({ name: 'product_ingredient' })
@Check('ck_product_ingredient_order', 'sort_order > 0')
export class ProductIngredient {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_product_ingredient' })
  productId: string

  @PrimaryColumn({ type: 'smallint', primaryKeyConstraintName: 'pk_product_ingredient' })
  sortOrder: number

  @Column({ type: 'varchar', length: 80 })
  name: string

  @ManyToOne(() => Product, (product) => product.ingredients, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'product_ingredient_product_id_fkey',
  })
  product?: Relation<Product>
}
