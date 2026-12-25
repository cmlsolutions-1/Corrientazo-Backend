import { Body, Controller, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { RateLimit } from '../../../common/rate-limit/rate-limit.decorator.js'
import { Public } from '../../../common/auth/auth.decorators.js'
import { WebhookAckDto } from '../dto/payment.dto.js'
import { PaymentWebhookService } from './payment-webhook.service.js'

@ApiTags('webhooks')
@Public()
@Controller('webhooks')
export class PaymentWebhookController {
  constructor(private readonly webhooks: PaymentWebhookService) {}

  @RateLimit('sensitive')
  @Post('wompi')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Eventos de Wompi (transaction.updated)',
    description:
      'Público: se autentica con la firma del evento (signature.checksum y X-Event-Checksum). ' +
      'Responde 200 a todo evento válido, aunque no cambie nada (duplicado, transición inválida, ' +
      'referencia desconocida o monto distinto), para que Wompi no lo reintente.',
  })
  @ApiHeader({ name: 'X-Event-Checksum', required: false })
  @ApiOkResponse({ type: WebhookAckDto })
  @ApiBadRequestResponse({ description: 'INVALID_EVENT (formato inesperado)' })
  @ApiUnauthorizedResponse({
    description: 'INVALID_EVENT_SIGNATURE (firma inválida o evento viejo)',
  })
  async receive(
    // Sin DTO a propósito: la firma se verifica sobre el evento tal como llega.
    @Body() body: unknown,
    @Headers('x-event-checksum') checksum: string | undefined,
  ): Promise<WebhookAckDto> {
    return { outcome: await this.webhooks.handle(body, checksum) }
  }
}
