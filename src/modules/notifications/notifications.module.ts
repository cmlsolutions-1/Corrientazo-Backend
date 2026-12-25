import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Notification } from './entities/notification.entity.js'
import { NotificationsController } from './notifications.controller.js'
import { NotificationsListener } from './notifications.listener.js'
import { NotificationsService } from './notifications.service.js'

/** Centro de actividad: avisos persistentes a partir de los eventos de dominio (después del commit). */
@Module({
  imports: [TypeOrmModule.forFeature([Notification])],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsListener],
  exports: [NotificationsService],
})
export class NotificationsModule {}
