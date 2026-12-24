import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DeliveryFeeService } from './delivery-fee.service.js'
import { DeliveryFeeTier } from './entities/delivery-fee-tier.entity.js'

/** Finanzas. En la Fase 4 solo las tarifas de domicilio; el resto llega en las Fases 5 y 8. */
@Module({
  imports: [TypeOrmModule.forFeature([DeliveryFeeTier])],
  providers: [DeliveryFeeService],
  exports: [DeliveryFeeService],
})
export class FinanceModule {}
