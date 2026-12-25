import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsBoolean, IsOptional } from 'class-validator'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import type { Notification } from '../entities/notification.entity.js'

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value

export class NotificationsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'true = solo las no leídas' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'unread debe ser true o false.' })
  unread?: boolean
}

export class NotificationDto {
  @ApiProperty({ format: 'uuid' }) id: string
  @ApiProperty() message: string
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Pedido relacionado' })
  orderId: string | null
  @ApiProperty() read: boolean
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) readAt: string | null
  @ApiProperty({ format: 'date-time' }) createdAt: string

  static from(notification: Notification): NotificationDto {
    return {
      id: notification.id,
      message: notification.message,
      orderId: notification.orderId,
      read: notification.readAt !== null,
      readAt: notification.readAt?.toISOString() ?? null,
      createdAt: notification.createdAt.toISOString(),
    }
  }
}

export class NotificationPageDto {
  @ApiProperty({ type: NotificationDto, isArray: true }) items: NotificationDto[]
  @ApiProperty() total: number
  @ApiProperty() limit: number
  @ApiProperty() offset: number
  @ApiProperty({ description: 'No leídas en total (para el contador)' }) unreadCount: number
}

export class UnreadCountDto {
  @ApiProperty() unreadCount: number
}

export class MarkAllReadDto {
  @ApiProperty({ description: 'Cuántas se marcaron' }) updated: number
}
