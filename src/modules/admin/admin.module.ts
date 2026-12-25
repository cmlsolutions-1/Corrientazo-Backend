import { Module } from '@nestjs/common'
import { FinanceModule } from '../finance/finance.module.js'
import { IdentityModule } from '../identity/identity.module.js'
import { AdminOrdersController } from './orders/admin-orders.controller.js'
import { AdminOrdersService } from './orders/admin-orders.service.js'
import { AdminRestaurantsController } from './restaurants/admin-restaurants.controller.js'
import { AdminRestaurantsService } from './restaurants/admin-restaurants.service.js'

/**
 * Endpoints del superadministrador que orquestan otros contextos: alta y administración de
 * restaurantes (identidad + restaurantes + finanzas) y la vista de pedidos de la plataforma.
 */
@Module({
  imports: [IdentityModule, FinanceModule],
  controllers: [AdminRestaurantsController, AdminOrdersController],
  providers: [AdminRestaurantsService, AdminOrdersService],
})
export class AdminModule {}
