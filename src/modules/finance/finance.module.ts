import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DeliveryFeeService } from './delivery-fee.service.js'
import { CommissionRule } from './entities/commission-rule.entity.js'
import { DeliveryFeeTier } from './entities/delivery-fee-tier.entity.js'
import { PlatformPaymentMethod } from './entities/platform-payment-method.entity.js'
import { PlatformPromotion } from './entities/platform-promotion.entity.js'
import { SettlementService } from './settlement.service.js'

/**
 * Finanzas: tarifas de domicilio, comisiones por defecto, promociones de Corrientazo y medios de
 * pago de la plataforma. La administración y las liquidaciones llegan en la Fase 8.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DeliveryFeeTier,
      CommissionRule,
      PlatformPromotion,
      PlatformPaymentMethod,
    ]),
  ],
  providers: [DeliveryFeeService, SettlementService],
  exports: [DeliveryFeeService, SettlementService, TypeOrmModule],
})
export class FinanceModule {}
