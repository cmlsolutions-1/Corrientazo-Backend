import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource, EntityManager } from 'typeorm'
import { DomainException } from '../../../common/errors/domain.exception.js'
import { Courier } from '../../logistics/entities/courier.entity.js'
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js'
import type { PayoutAccountDto, SetPayoutAccountDto } from '../dto/payout.dto.js'
import { PayoutAccount } from '../entities/payout-account.entity.js'
import type { BeneficiaryType } from '../entities/provider-payout.entity.js'
import { FinanceErrors } from '../finance.errors.js'
import { isMaskedDestination } from './payout-rules.js'

const OWNER_COLUMN = { RESTAURANT: 'restaurantId', COURIER: 'courierId' } as const

export const unmaskedDestination = () =>
  new DomainException(
    'VALIDATION_ERROR',
    'Describe la cuenta con sus dígitos ocultos, por ejemplo Banco ••••1234.',
    HttpStatus.BAD_REQUEST,
    [
      {
        field: 'destinationMasked',
        messages: ['Usa • o * para ocultar los dígitos y deja visibles como máximo cuatro.'],
      },
    ],
  )

export function toPayoutAccountDto(account: PayoutAccount): PayoutAccountDto {
  return {
    id: account.id,
    beneficiaryLabel: account.beneficiaryLabel,
    destinationMasked: account.destinationMasked,
    active: account.active,
    createdAt: account.createdAt.toISOString(),
  }
}

/** Cuentas vinculadas de los proveedores (`ProviderEditor` de `AdminProviders`). */
@Injectable()
export class PayoutAccountsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async current(type: BeneficiaryType, providerId: string): Promise<PayoutAccountDto> {
    await this.assertProvider(this.dataSource.manager, type, providerId, false)
    const account = await this.activeOf(this.dataSource.manager, type, providerId)
    if (!account) throw FinanceErrors.payoutAccountNotFound()
    return toPayoutAccountDto(account)
  }

  /**
   * Vincula una cuenta nueva y desactiva la anterior en la misma transacción. Se bloquea la fila
   * del proveedor para que dos cambios simultáneos no choquen con el índice de "una activa". Las
   * liquidaciones ya autorizadas conservan su copia de la cuenta anterior.
   */
  async replace(
    type: BeneficiaryType,
    providerId: string,
    dto: SetPayoutAccountDto,
  ): Promise<PayoutAccountDto> {
    if (!isMaskedDestination(dto.destinationMasked)) throw unmaskedDestination()
    const id = await this.dataSource.transaction(async (manager) => {
      await this.assertProvider(manager, type, providerId, true)
      const column = OWNER_COLUMN[type]
      await manager.update(PayoutAccount, { [column]: providerId, active: true }, { active: false })
      const { identifiers } = await manager.insert(PayoutAccount, {
        [column]: providerId,
        beneficiaryLabel: dto.beneficiaryLabel,
        destinationMasked: dto.destinationMasked,
      })
      return identifiers[0].id as string
    })
    return toPayoutAccountDto(await this.dataSource.manager.findOneByOrFail(PayoutAccount, { id }))
  }

  activeOf(
    manager: EntityManager,
    type: BeneficiaryType,
    providerId: string,
  ): Promise<PayoutAccount | null> {
    return manager.findOneBy(PayoutAccount, { [OWNER_COLUMN[type]]: providerId, active: true })
  }

  private async assertProvider(
    manager: EntityManager,
    type: BeneficiaryType,
    providerId: string,
    lock: boolean,
  ): Promise<void> {
    const entity = type === 'RESTAURANT' ? Restaurant : Courier
    const found = await manager.findOne<Restaurant | Courier>(entity, {
      where: { id: providerId },
      select: { id: true },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    })
    if (!found) {
      throw type === 'RESTAURANT'
        ? FinanceErrors.restaurantNotFound()
        : FinanceErrors.courierNotFound()
    }
  }
}
