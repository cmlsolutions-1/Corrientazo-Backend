import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { CreateDeliveryFeeTierDto, CreatePlatformPromotionDto } from './finance-config.dto.js'
import { RecordPayoutDto, SetPayoutAccountDto } from './payout.dto.js'

async function errors<T extends object>(type: new () => T, plain: object): Promise<string[]> {
  const found = await validate(plainToInstance(type, plain), {
    whitelist: true,
    forbidNonWhitelisted: true,
  })
  return found.map((error) => error.property)
}

describe('tramos de la tarifa (validación del ConfigPanel)', () => {
  it('acepta kilómetros positivos con hasta 2 decimales y tarifas enteras ≥ 0', async () => {
    expect(await errors(CreateDeliveryFeeTierDto, { maxKm: 2.5, fee: 0 })).toEqual([])
    expect(await errors(CreateDeliveryFeeTierDto, { maxKm: 10, fee: 9000, cityId: null })).toEqual(
      [],
    )
  })

  it.each([
    [{ maxKm: 0, fee: 1000 }, 'maxKm'],
    [{ maxKm: -1, fee: 1000 }, 'maxKm'],
    [{ maxKm: 1.234, fee: 1000 }, 'maxKm'],
    [{ maxKm: 1000, fee: 1000 }, 'maxKm'],
    [{ maxKm: 3, fee: -1 }, 'fee'],
    [{ maxKm: 3, fee: 1500.5 }, 'fee'],
    [{ maxKm: 3, fee: '4000' }, 'fee'],
    [{ maxKm: 3, fee: 4000, cityId: 'armenia' }, 'cityId'],
  ])('rechaza %o', async (plain, property) => {
    expect(await errors(CreateDeliveryFeeTierDto, plain)).toContain(property)
  })
})

describe('promociones de Corrientazo (PlatformPromotionsPanel)', () => {
  const valid = {
    name: 'Domicilio feliz',
    kind: 'DELIVERY',
    percent: 10,
    startsOn: '2026-12-24',
    endsOn: '2026-12-31',
  }

  it('acepta una promoción válida', async () => {
    expect(await errors(CreatePlatformPromotionDto, valid)).toEqual([])
  })

  it.each([
    [{ name: ' ab ' }, 'name'],
    [{ percent: 0 }, 'percent'],
    [{ percent: 101 }, 'percent'],
    [{ kind: 'TIP' }, 'kind'],
    [{ startsOn: '2026-02-30' }, 'startsOn'],
    [{ endsOn: '24/12/2026' }, 'endsOn'],
  ])('rechaza %o', async (change, property) => {
    expect(await errors(CreatePlatformPromotionDto, { ...valid, ...change })).toContain(property)
  })
})

describe('cuenta vinculada y referencia de pago', () => {
  it('exige los dos datos de la cuenta', async () => {
    expect(
      await errors(SetPayoutAccountDto, { beneficiaryLabel: ' ', destinationMasked: '••••1' }),
    ).toEqual(['beneficiaryLabel'])
    expect(await errors(SetPayoutAccountDto, { beneficiaryLabel: 'X' })).toEqual([
      'destinationMasked',
    ])
  })

  it('la referencia de Wompi tiene al menos 4 caracteres sin contar espacios', async () => {
    expect(await errors(RecordPayoutDto, { wompiReference: '  ab1 ' })).toEqual(['wompiReference'])
    expect(await errors(RecordPayoutDto, { wompiReference: 'WOMPI-1' })).toEqual([])
  })
})
