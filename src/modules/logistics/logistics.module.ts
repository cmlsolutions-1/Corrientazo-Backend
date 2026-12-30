import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { GeoModule } from '../../common/geo/geo.module.js'
import { FinanceModule } from '../finance/finance.module.js'
import { AppUser } from '../identity/entities/app-user.entity.js'
import { IdentityModule } from '../identity/identity.module.js'
import { CustomerOrder } from '../ordering/entities/customer-order.entity.js'
import { City } from '../territory/entities/city.entity.js'
import { AdminLogisticsController } from './admin/admin-logistics.controller.js'
import { CourierAdminService } from './admin/courier-admin.service.js'
import { CourierAssignmentService } from './admin/courier-assignment.service.js'
import { DeliveryFailuresService } from './admin/delivery-failures.service.js'
import { CourierDeliveriesService } from './courier/courier-deliveries.service.js'
import { CourierProfileService } from './courier/courier-profile.service.js'
import { CourierController } from './courier/courier.controller.js'
import { ChatRateLimiter } from './chat/chat-rate-limiter.js'
import {
  AdminChatController,
  CourierChatController,
  CustomerChatController,
} from './chat/chat.controllers.js'
import { OrderChatService } from './chat/order-chat.service.js'
import { DeliveryLifecycleHooks } from './delivery-lifecycle.hooks.js'
import { DispatchService } from './dispatch/dispatch.service.js'
import { DeliveryAssignmentRejection } from './entities/assignment-rejection.entity.js'
import { DeliveryCallAttempt } from './entities/delivery-call-attempt.entity.js'
import { OrderChatMessage } from './entities/order-chat-message.entity.js'
import { OrderChatRead } from './entities/order-chat-read.entity.js'
import { CourierCompany } from './entities/courier-company.entity.js'
import { CourierIncident } from './entities/courier-incident.entity.js'
import { Courier } from './entities/courier.entity.js'
import { Delivery } from './entities/delivery.entity.js'
import { DeliveryEventsLogListener } from './events/delivery-events.listener.js'
import { TrackingController } from './tracking/tracking.controller.js'
import { TrackingService } from './tracking/tracking.service.js'

/**
 * Logística: domiciliarios, empresas, novedades y entregas (asignación automática, QR de recogida
 * y entrega, seguimiento). Se engancha al pedido con `DeliveryLifecycleHooks`, que el módulo de
 * pedidos usa como su `OrderLifecycleHooks`. No importa el módulo de pedidos (solo sus entidades y
 * `applyStatusChange`), así que no hay dependencia circular entre módulos.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      CourierCompany,
      Courier,
      CourierIncident,
      Delivery,
      DeliveryAssignmentRejection,
      DeliveryCallAttempt,
      OrderChatMessage,
      OrderChatRead,
      CustomerOrder,
      AppUser,
      City,
    ]),
    GeoModule,
    FinanceModule,
    IdentityModule,
  ],
  controllers: [
    CourierController,
    CourierChatController,
    TrackingController,
    CustomerChatController,
    AdminLogisticsController,
    AdminChatController,
  ],
  providers: [
    DispatchService,
    DeliveryLifecycleHooks,
    CourierProfileService,
    CourierDeliveriesService,
    TrackingService,
    CourierAdminService,
    CourierAssignmentService,
    DeliveryFailuresService,
    DeliveryEventsLogListener,
    OrderChatService,
    ChatRateLimiter,
  ],
  exports: [DispatchService, DeliveryLifecycleHooks],
})
export class LogisticsModule {}
