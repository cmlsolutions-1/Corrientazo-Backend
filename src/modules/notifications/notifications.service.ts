import { HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, type Repository } from 'typeorm'
import { DomainException } from '../../common/errors/domain.exception.js'
import {
  NotificationDto,
  type NotificationPageDto,
  type NotificationsQueryDto,
} from './dto/notification.dto.js'
import { Notification } from './entities/notification.entity.js'

export interface NotificationDraft {
  userId: string
  orderId: string | null
  message: string
}

const MAX_MESSAGE = 500

export const notificationNotFound = () =>
  new DomainException('NOTIFICATION_NOT_FOUND', 'Notificación no encontrada.', HttpStatus.NOT_FOUND)

/** Centro de actividad: cada usuario solo ve y marca las suyas. */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification) private readonly notifications: Repository<Notification>,
  ) {}

  async notify(drafts: readonly NotificationDraft[]): Promise<void> {
    if (!drafts.length) return
    await this.notifications.insert(
      drafts.map((draft) => ({ ...draft, message: draft.message.slice(0, MAX_MESSAGE) })),
    )
  }

  async list(userId: string, query: NotificationsQueryDto): Promise<NotificationPageDto> {
    const [[rows, total], unreadCount] = await Promise.all([
      this.notifications.findAndCount({
        where: { userId, ...(query.unread ? { readAt: IsNull() } : {}) },
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: query.offset,
        take: query.limit,
      }),
      this.unreadCount(userId),
    ])
    return {
      items: rows.map((row) => NotificationDto.from(row)),
      total,
      limit: query.limit,
      offset: query.offset,
      unreadCount,
    }
  }

  unreadCount(userId: string): Promise<number> {
    return this.notifications.countBy({ userId, readAt: IsNull() })
  }

  /** Idempotente: marcar otra vez una ya leída la devuelve igual. La de otro usuario es 404. */
  async markRead(userId: string, id: string): Promise<NotificationDto> {
    await this.notifications.update({ id, userId, readAt: IsNull() }, { readAt: () => 'now()' })
    const notification = await this.notifications.findOneBy({ id, userId })
    if (!notification) throw notificationNotFound()
    return NotificationDto.from(notification)
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.notifications.update(
      { userId, readAt: IsNull() },
      { readAt: () => 'now()' },
    )
    return result.affected ?? 0
  }
}
