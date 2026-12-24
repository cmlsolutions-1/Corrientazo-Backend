import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm'
import { Allergen } from './allergen.entity.js'
import { Product } from './product.entity.js'

/** Alérgenos de un producto (schema.sql §4, `product_allergen`). */
@Entity({ name: 'product_allergen' })
@Index('ix_product_allergen_allergen', ['allergenId'])
export class ProductAllergen {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_product_allergen' })
  productId: string

  @PrimaryColumn({ type: 'smallint', primaryKeyConstraintName: 'pk_product_allergen' })
  allergenId: number

  @ManyToOne(() => Product, (product) => product.allergens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'product_allergen_product_id_fkey' })
  product?: Relation<Product>

  @ManyToOne(() => Allergen)
  @JoinColumn({
    name: 'allergen_id',
    foreignKeyConstraintName: 'product_allergen_allergen_id_fkey',
  })
  allergen?: Allergen
}
