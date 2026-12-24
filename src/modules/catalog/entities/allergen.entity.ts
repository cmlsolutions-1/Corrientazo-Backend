import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm'

/** Catálogo global de alérgenos (schema.sql §4, `allergen`). */
@Entity({ name: 'allergen' })
@Unique('uq_allergen_name', ['name'])
export class Allergen {
  @PrimaryGeneratedColumn('identity', {
    type: 'smallint',
    generatedIdentity: 'ALWAYS',
    primaryKeyConstraintName: 'allergen_pkey',
  })
  id: number

  @Column({ type: 'varchar', length: 60 })
  name: string
}
