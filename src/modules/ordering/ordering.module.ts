import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CustomerAccountModule } from '../customer-account/customer-account.module.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
import { LogisticsModule } from '../logistics/logistics.module.js'
import { PaymentsModule } from '../payments/payments.module.js'
import { RestaurantsModule } from '../restaurants/restaurants.module.js'
import { CheckoutExpiryTask } from './checkout/checkout-expiry.task.js'
import { CheckoutController } from './checkout/checkout.controller.js'
import { CheckoutService } from './checkout/checkout.service.js'
import { CompositeOrderLifecycleHooks } from './composite-lifecycle.hooks.js'
import { Checkout } from './entities/checkout.entity.js'
import { CustomerOrder } from './entities/customer-order.entity.js'
import { OrderEvent } from './entities/order-event.entity.js'
import { OrderItemOption } from './entities/order-item-option.entity.js'
import { OrderItem } from './entities/order-item.entity.js'
import { OrderEventsLogListener } from './events/order-events.listener.js'
import { OrderLifecycleHooks } from './order-lifecycle.hooks.js'
import { CustomerOrdersController } from './orders/customer-orders.controller.js'
import { OrderTransitionsService } from './orders/order-transitions.service.js'
import { OrdersService } from './orders/orders.service.js'
import { RestaurantOrdersController } from './orders/restaurant-orders.controller.js'

/**
 * Compra y pedidos: checkout, pedidos, máquina de estados y su historial. La entrega y el cobro
 * se enganchan con `OrderLifecycleHooks` (`CompositeOrderLifecycleHooks`): logística y pagos.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Checkout,
      CustomerOrder,
      OrderItem,
      OrderItemOption,
      OrderEvent,
      AppUser,
    ]),
    CustomerAccountModule,
    RestaurantsModule,
    LogisticsModule,
    PaymentsModule,
  ],
  controllers: [CheckoutController, CustomerOrdersController, RestaurantOrdersController],
  providers: [
    CheckoutService,
    OrdersService,
    OrderTransitionsService,
    OrderEventsLogListener,
    CheckoutExpiryTask,
    { provide: OrderLifecycleHooks, useClass: CompositeOrderLifecycleHooks },
  ],
  exports: [OrderTransitionsService],
})
export class OrderingModule {}
