import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'
import { CHAT_AUTHOR_ROLES, type ChatAuthorRole } from '../entities/order-chat-message.entity.js'
import { CHAT_TEXT_MAX, QUICK_REPLY_CODES, type ChatWindow } from './chat-rules.js'

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value

export class ChatMessagesQueryDto {
  @ApiPropertyOptional({
    example: '120',
    description: 'Cursor: solo mensajes con id mayor (el `nextAfter` de la respuesta anterior)',
  })
  @IsOptional()
  @Matches(/^\d{1,18}$/, { message: 'after debe ser el id de un mensaje.' })
  after?: string

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit debe ser un entero.' })
  @Min(1, { message: 'limit debe ser al menos 1.' })
  @Max(100, { message: 'limit admite máximo 100.' })
  limit: number = 50
}

/** Exactamente uno de los dos: un mensaje rápido o texto libre. */
export class SendChatMessageDto {
  @ApiPropertyOptional({ enum: QUICK_REPLY_CODES, description: 'Mensaje rápido de tu rol' })
  @IsOptional()
  @IsIn(QUICK_REPLY_CODES, { message: 'Elige un mensaje rápido válido.' })
  quickReply?: string

  @ApiPropertyOptional({ maxLength: CHAT_TEXT_MAX, example: '¿Es la casa de la esquina?' })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MaxLength(CHAT_TEXT_MAX, { message: `El mensaje admite máximo ${CHAT_TEXT_MAX} caracteres.` })
  text?: string
}

export class ChatAuthorDto {
  @ApiProperty({ enum: CHAT_AUTHOR_ROLES }) role: ChatAuthorRole
  @ApiProperty({ example: 'Juan David' }) name: string
}

export class ChatMessageDto {
  @ApiProperty({ example: '121', description: 'Creciente: sirve de cursor' }) id: string
  @ApiProperty({ type: ChatAuthorDto }) author: ChatAuthorDto
  @ApiProperty({ description: 'Lo envió quien consulta' }) mine: boolean
  @ApiProperty({ type: String, nullable: true, example: 'ARRIVED' }) quickReply: string | null
  @ApiProperty({ example: 'Ya llegué' }) body: string
  @ApiProperty({ format: 'date-time' }) createdAt: string
}

export class QuickReplyDto {
  @ApiProperty({ example: 'ARRIVED' }) code: string
  @ApiProperty({ example: 'Ya llegué' }) text: string
}

export class ChatPageDto {
  @ApiProperty({ type: ChatMessageDto, isArray: true, description: 'Del más antiguo al más nuevo' })
  items: ChatMessageDto[]
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Cursor para la siguiente consulta (`?after=`); null si no hay mensajes',
  })
  nextAfter: string | null
  @ApiProperty({ description: 'Hay más mensajes después de esta página' }) hasMore: boolean
  @ApiProperty({ enum: ['OPEN', 'CLOSED'], description: 'CLOSED = solo lectura' })
  window: Exclude<ChatWindow, 'NOT_OPEN'>
  @ApiProperty({ description: 'Quien consulta puede escribir ahora' }) canWrite: boolean
  @ApiProperty({ description: 'Mensajes del otro participante sin leer (el admin: 0)' })
  unreadCount: number
  @ApiProperty({ type: QuickReplyDto, isArray: true, description: 'Los de tu rol (admin: vacío)' })
  quickReplies: QuickReplyDto[]
}

export class ChatUnreadDto {
  @ApiProperty() unreadCount: number
}
