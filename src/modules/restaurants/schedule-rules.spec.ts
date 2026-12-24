import { findScheduleIssues, type ServiceScheduleInput } from './schedule-rules.js'

const lunch = (overrides: Partial<ServiceScheduleInput> = {}): ServiceScheduleInput => ({
  mealService: 'LUNCH',
  active: true,
  schedules: [{ weekday: 1, opensAt: '11:00', closesAt: '16:30' }],
  ...overrides,
})

describe('findScheduleIssues', () => {
  it('acepta un servicio válido y uno inactivo sin días', () => {
    expect(
      findScheduleIssues([lunch(), lunch({ mealService: 'DINNER', active: false, schedules: [] })]),
    ).toEqual([])
  })

  it('un servicio activo necesita al menos un día', () => {
    expect(findScheduleIssues([lunch({ schedules: [] })])).toEqual([
      { field: 'services.0.schedules', messages: ['Un servicio activo necesita al menos un día.'] },
    ])
  })

  it.each([
    ['igual', '11:00'],
    ['anterior', '10:59'],
  ])(
    'rechaza una hora final %s a la inicial, también en servicios inactivos',
    (_case, closesAt) => {
      for (const active of [true, false]) {
        expect(
          findScheduleIssues([
            lunch({ active, schedules: [{ weekday: 2, opensAt: '11:00', closesAt }] }),
          ]),
        ).toEqual([
          {
            field: 'services.0.schedules.0.closesAt',
            messages: ['La hora final debe ser posterior a la inicial.'],
          },
        ])
      }
    },
  )

  it('rechaza servicios y días repetidos', () => {
    const issues = findScheduleIssues([
      lunch({
        schedules: [
          { weekday: 1, opensAt: '11:00', closesAt: '15:00' },
          { weekday: 1, opensAt: '12:00', closesAt: '16:00' },
        ],
      }),
      lunch(),
    ])
    expect(issues.map((issue) => issue.field)).toEqual([
      'services.0.schedules.1.weekday',
      'services.1.mealService',
    ])
  })
})
