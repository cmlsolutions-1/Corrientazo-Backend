import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser } from '../../common/auth/auth.decorators.js'
import {
  MarkAllReadDto,
  NotificationDto,
  NotificationPageDto,
  NotificationsQueryDto,
  UnreadCountDto,
} from './dto/notification.dto.js'
import { notificationNotFound, NotificationsService } from './notifications.service.js'

export const notificationIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => notificationNotFound(),
})

/** Cualquier rol autenticado; cada uno solo las suyas. Sin push, correo ni websockets. */
@ApiTags('notifications')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Mis notificaciones, de la más reciente a la más vieja' })
  @ApiOkResponse({ type: NotificationPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: NotificationsQueryDto,
  ): Promise<NotificationPageDto> {
    return this.notifications.list(user.id, query)
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Contador de no leídas' })
  @ApiOkResponse({ type: UnreadCountDto })
  async unreadCount(@CurrentUser() user: AuthenticatedUser): Promise<UnreadCountDto> {
    return { unreadCount: await this.notifications.unreadCount(user.id) }
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marca todas como leídas' })
  @ApiOkResponse({ type: MarkAllReadDto })
  async markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<MarkAllReadDto> {
    return { updated: await this.notifications.markAllRead(user.id) }
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marca una como leída (idempotente)' })
  @ApiOkResponse({ type: NotificationDto })
  @ApiNotFoundResponse({ description: 'NOTIFICATION_NOT_FOUND (también si es de otro usuario)' })
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', notificationIdPipe) id: string,
  ): Promise<NotificationDto> {
    return this.notifications.markRead(user.id, id)
  }
}
