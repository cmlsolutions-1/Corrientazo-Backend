import { USER_ROLES } from '../identity/entities/app-user.entity.js'
import { ORDER_STATUSES } from './entities/customer-order.entity.js'
import { allowedTransitions, canTransition } from './order-state-machine.js'

/** `allowedTransition` del frontend, como lista: (de, a, rol). */
const ALLOWED = new Set([
  'PENDING>CONFIRMED>RESTAURANT',
  'PENDING>REJECTED>RESTAURANT',
  'CONFIRMED>PREPARING>RESTAURANT',
  'PREPARING>READY>RESTAURANT',
  'READY>ON_THE_WAY>COURIER',
  'ON_THE_WAY>DELIVERED>COURIER',
  'ON_THE_WAY>NOT_RECEIVED>COURIER',
  'PENDING>CANCELLED>CUSTOMER',
])

describe('canTransition (OrderStateMachine)', () => {
  const cases = ORDER_STATUSES.flatMap((from) =>
    ORDER_STATUSES.flatMap((to) => USER_ROLES.map((role) => [from, to, role] as const)),
  )

  it.each(cases)('%s → %s por %s', (from, to, role) => {
    expect(canTransition(from, to, role)).toBe(ALLOWED.has(`${from}>${to}>${role}`))
  })

  it('el superadmin no cambia estados por esta vía', () => {
    expect(
      cases.filter(([, , role]) => role === 'SUPERADMIN').some((c) => canTransition(...c)),
    ).toBe(false)
  })

  it('los estados finales no tienen salida', () => {
    for (const from of ['DELIVERED', 'NOT_RECEIVED', 'REJECTED', 'CANCELLED'] as const) {
      for (const to of ORDER_STATUSES) {
        for (const role of USER_ROLES) expect(canTransition(from, to, role)).toBe(false)
      }
    }
  })
})

describe('allowedTransitions', () => {
  it('lista los destinos válidos por rol', () => {
    expect(allowedTransitions('PENDING', 'RESTAURANT')).toEqual(['CONFIRMED', 'REJECTED'])
    expect(allowedTransitions('PENDING', 'CUSTOMER')).toEqual(['CANCELLED'])
    expect(allowedTransitions('CONFIRMED', 'CUSTOMER')).toEqual([])
    expect(allowedTransitions('ON_THE_WAY', 'COURIER')).toEqual(['DELIVERED', 'NOT_RECEIVED'])
    expect(allowedTransitions('DELIVERED', 'RESTAURANT')).toEqual([])
  })
})
