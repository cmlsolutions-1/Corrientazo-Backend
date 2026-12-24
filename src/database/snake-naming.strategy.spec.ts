import { SnakeNamingStrategy } from './snake-naming.strategy.js'

describe('SnakeNamingStrategy', () => {
  const strategy = new SnakeNamingStrategy()

  it('convierte clases y propiedades a snake_case', () => {
    expect(strategy.tableName('CustomerOrder', undefined)).toBe('customer_order')
    expect(strategy.columnName('prepEstimateMinutes', undefined, [])).toBe('prep_estimate_minutes')
    expect(strategy.joinColumnName('restaurant', 'id')).toBe('restaurant_id')
  })

  it('respeta los nombres explícitos', () => {
    expect(strategy.tableName('User', 'app_user')).toBe('app_user')
    expect(strategy.columnName('email', 'email', [])).toBe('email')
  })

  it('antepone el prefijo de las columnas embebidas', () => {
    expect(strategy.columnName('line', undefined, ['address'])).toBe('address_line')
  })
})
