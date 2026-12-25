import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { City } from '../territory/entities/city.entity.js'
import { AdminFinanceController } from './admin/admin-finance.controller.js'
import { FinanceConfigService } from './admin/finance-config.service.js'
import { PlatformPromotionsService } from './admin/platform-promotions.service.js'
import { DeliveryFeeService } from './delivery-fee.service.js'
import { CommissionRule } from './entities/commission-rule.entity.js'
import { DeliveryFeeTier } from './entities/delivery-fee-tier.entity.js'
import { PayoutAccount } from './entities/payout-account.entity.js'
import { PlatformPaymentMethod } from './entities/platform-payment-method.entity.js'
import { PlatformPromotion } from './entities/platform-promotion.entity.js'
import { ProviderPayout } from './entities/provider-payout.entity.js'
import { PayoutAccountsService } from './payouts/payout-accounts.service.js'
import { PayoutService } from './payouts/payout.service.js'
import { FinanceReportsService } from './reports/finance-reports.service.js'
import {
  CourierFinanceController,
  RestaurantFinanceController,
} from './reports/provider-finance.controller.js'
import { SettlementService } from './settlement.service.js'

/**
 * Finanzas: tarifas de domicilio, comisiones por defecto, promociones de Corrientazo, medios de
 * pago de la plataforma, cuentas vinculadas, liquidaciones y reportes. Lee los pedidos, entregas y
 * cobros con sus entidades (registradas por sus módulos) para no importar esos módulos, que ya
 * dependen de este.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DeliveryFeeTier,
      CommissionRule,
      PlatformPromotion,
      PlatformPaymentMethod,
      PayoutAccount,
      ProviderPayout,
      City,
    ]),
  ],
  controllers: [AdminFinanceController, RestaurantFinanceController, CourierFinanceController],
  providers: [
    DeliveryFeeService,
    SettlementService,
    FinanceConfigService,
    PlatformPromotionsService,
    PayoutService,
    PayoutAccountsService,
    FinanceReportsService,
  ],
  exports: [DeliveryFeeService, SettlementService, PayoutAccountsService, TypeOrmModule],
})
export class FinanceModule {}
