import {
  Body,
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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { RateLimit } from '../../../common/rate-limit/rate-limit.decorator.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import { LogisticsErrors } from '../logistics.errors.js'
import {
  ChatMessageDto,
  ChatMessagesQueryDto,
  ChatPageDto,
  ChatUnreadDto,
  SendChatMessageDto,
} from './chat.dto.js'
import { OrderChatService } from './order-chat.service.js'

const customerOrderId = new ParseUUIDPipe({
  exceptionFactory: () => OrderingErrors.orderNotFound(),
})
const courierOrderId = new ParseUUIDPipe({
  exceptionFactory: () => LogisticsErrors.deliveryNotFound(),
})

const WINDOW_DOC =
  'Se habilita al verificar la recogida (EN_CAMINO) y queda en solo lectura al entregar, al no ' +
  'completar la entrega o si el pedido se cierra. Sondeo con `?after=` (sin WebSocket).'
const NOT_OPEN = 'CHAT_NOT_OPEN: el domiciliario aún no recoge el pedido'
const CLOSED = 'CHAT_NOT_OPEN o CHAT_CLOSED (pedido terminado: solo lectura)'
const LIMITED = 'TOO_MANY_REQUESTS por usuario y pedido (CHAT_MESSAGE_LIMIT), con Retry-After'

export class CallAttemptDto {
  @ApiProperty({ format: 'date-time' }) attemptedAt: string
}

@ApiTags('cliente: chat del pedido')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol CUSTOMER' })
@ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND (también si es de otro cliente)' })
@Roles('CUSTOMER')
@Controller('orders/:orderId/chat')
export class CustomerChatController {
  constructor(private readonly chat: OrderChatService) {}

  @Get('messages')
  @ApiOperation({ summary: 'Chat con el domiciliario de mi pedido', description: WINDOW_DOC })
  @ApiOkResponse({ type: ChatPageDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', customerOrderId) orderId: string,
    @Query() query: ChatMessagesQueryDto,
  ): Promise<ChatPageDto> {
    return this.chat.list({ userId: user.id, role: 'CUSTOMER' }, orderId, query)
  }

  @Post('messages')
  @ApiOperation({
    summary: 'Escribir al domiciliario (mensaje rápido o texto)',
    description: 'Avisa al domiciliario asignado. Solo mientras el pedido va en camino.',
  })
  @ApiCreatedResponse({ type: ChatMessageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiUnprocessableEntityResponse({ description: 'QUICK_REPLY_NOT_ALLOWED' })
  @ApiConflictResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({ description: LIMITED })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', customerOrderId) orderId: string,
    @Body() dto: SendChatMessageDto,
  ): Promise<ChatMessageDto> {
    return this.chat.send({ userId: user.id, role: 'CUSTOMER' }, orderId, dto)
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Mensajes del domiciliario sin leer' })
  @ApiOkResponse({ type: ChatUnreadDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  unread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', customerOrderId) orderId: string,
  ): Promise<ChatUnreadDto> {
    return this.chat.unreadCount({ userId: user.id, role: 'CUSTOMER' }, orderId)
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marcar como leído hasta el último mensaje' })
  @ApiOkResponse({ type: ChatUnreadDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', customerOrderId) orderId: string,
  ): Promise<ChatUnreadDto> {
    return this.chat.markRead({ userId: user.id, role: 'CUSTOMER' }, orderId)
  }
}

@ApiTags('domiciliario')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol COURIER' })
@ApiNotFoundResponse({
  description: 'DELIVERY_NOT_FOUND (de otro domiciliario o ya reasignado a otro)',
})
@Roles('COURIER')
@Controller('courier/me/deliveries/:orderId')
export class CourierChatController {
  constructor(private readonly chat: OrderChatService) {}

  @Get('chat/messages')
  @ApiOperation({ summary: 'Chat con el cliente del pedido', description: WINDOW_DOC })
  @ApiOkResponse({ type: ChatPageDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', courierOrderId) orderId: string,
    @Query() query: ChatMessagesQueryDto,
  ): Promise<ChatPageDto> {
    return this.chat.list({ userId: user.id, role: 'COURIER' }, orderId, query)
  }

  @Post('chat/messages')
  @ApiOperation({
    summary: 'Escribir al cliente (mensaje rápido o texto)',
    description: 'Avisa al cliente. Solo mientras el pedido va en camino.',
  })
  @ApiCreatedResponse({ type: ChatMessageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiUnprocessableEntityResponse({ description: 'QUICK_REPLY_NOT_ALLOWED' })
  @ApiConflictResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({ description: LIMITED })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', courierOrderId) orderId: string,
    @Body() dto: SendChatMessageDto,
  ): Promise<ChatMessageDto> {
    return this.chat.send({ userId: user.id, role: 'COURIER' }, orderId, dto)
  }

  @Get('chat/unread-count')
  @ApiOperation({ summary: 'Mensajes del cliente sin leer' })
  @ApiOkResponse({ type: ChatUnreadDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  unread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', courierOrderId) orderId: string,
  ): Promise<ChatUnreadDto> {
    return this.chat.unreadCount({ userId: user.id, role: 'COURIER' }, orderId)
  }

  @Post('chat/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marcar como leído hasta el último mensaje' })
  @ApiOkResponse({ type: ChatUnreadDto })
  @ApiConflictResponse({ description: NOT_OPEN })
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', courierOrderId) orderId: string,
  ): Promise<ChatUnreadDto> {
    return this.chat.markRead({ userId: user.id, role: 'COURIER' }, orderId)
  }

  @Post('call-attempts')
  @RateLimit('sensitive')
  @ApiOperation({
    summary: 'Registrar que tocó "Llamar al cliente"',
    description:
      'Guarda quién y cuándo (para el caso de entrega no completada). El teléfono sale en ' +
      '`GET /courier/me/deliveries/:orderId` mientras el pedido va en camino.',
  })
  @ApiCreatedResponse({ type: CallAttemptDto })
  @ApiConflictResponse({ description: CLOSED })
  callAttempt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', courierOrderId) orderId: string,
  ): Promise<CallAttemptDto> {
    return this.chat.recordCall(user.id, orderId)
  }
}

@ApiTags('admin: logística')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@Roles('SUPERADMIN')
@Controller('admin/orders/:orderId/chat')
export class AdminChatController {
  constructor(private readonly chat: OrderChatService) {}

  @Get('messages')
  @ApiOperation({
    summary: 'Leer el chat de un pedido con novedad o entrega no completada',
    description:
      'Solo lectura. Provisional hasta el caso completo (bloque C): exige `delivery.failed_at` o ' +
      'una novedad del domiciliario asignado reportada entre la recogida y la entrega.',
  })
  @ApiOkResponse({ type: ChatPageDto })
  @ApiForbiddenResponse({ description: 'FORBIDDEN (rol) o CHAT_NOT_AVAILABLE (sin caso)' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  @ApiConflictResponse({ description: NOT_OPEN })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', customerOrderId) orderId: string,
    @Query() query: ChatMessagesQueryDto,
  ): Promise<ChatPageDto> {
    return this.chat.adminList(user.id, orderId, query)
  }
}
