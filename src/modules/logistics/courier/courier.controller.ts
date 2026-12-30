import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { RateLimit } from '../../../common/rate-limit/rate-limit.decorator.js'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import {
  AvailabilityDto,
  CourierDeliveriesQueryDto,
  CourierDeliveryDto,
  CourierDeliveryPageDto,
  CourierIncidentDto,
  CourierIncidentPageDto,
  CourierProfileDto,
  FailDeliveryDto,
  LocationDto,
  NavigationDto,
  QrScanDto,
  RejectAssignmentDto,
  ReportIncidentDto,
} from '../dto/courier.dto.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { CourierDeliveriesService } from './courier-deliveries.service.js'
import { CourierProfileService } from './courier-profile.service.js'

const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => LogisticsErrors.deliveryNotFound(),
})
export const incidentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => LogisticsErrors.incidentNotFound(),
})

@ApiTags('domiciliario')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol COURIER' })
@ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND si la cuenta no tiene perfil' })
@Roles('COURIER')
@Controller('courier/me')
export class CourierController {
  constructor(
    private readonly profiles: CourierProfileService,
    private readonly deliveries: CourierDeliveriesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Mi perfil, disponibilidad y novedad abierta' })
  @ApiOkResponse({ type: CourierProfileDto })
  profile(@CurrentUser() user: AuthenticatedUser): Promise<CourierProfileDto> {
    return this.profiles.profile(user.id)
  }

  @Patch('availability')
  @ApiOperation({ summary: 'Conectarme o desconectarme' })
  @ApiOkResponse({ type: CourierProfileDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'COURIER_INCIDENT_OPEN: hay una novedad abierta' })
  availability(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AvailabilityDto,
  ): Promise<CourierProfileDto> {
    return this.profiles.setAvailability(user.id, dto.available)
  }

  @Put('location')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Compartir mi posición',
    description:
      'Solo la última posición, sin historial (ADR-25), y solo mientras llevo un pedido recogido ' +
      'EN_CAMINO. Se borra al entregar.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'LOCATION_NOT_ALLOWED: no hay un pedido en camino' })
  @ApiUnprocessableEntityResponse({ description: 'LOCATION_STALE: más de 15 min o futura' })
  shareLocation(@CurrentUser() user: AuthenticatedUser, @Body() dto: LocationDto): Promise<void> {
    return this.profiles.shareLocation(user.id, dto)
  }

  @Delete('location')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Dejar de compartir mi posición' })
  @ApiNoContentResponse()
  stopSharing(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.profiles.stopSharing(user.id)
  }

  @Get('deliveries')
  @ApiOperation({
    summary: 'Mi ruta (active, FIFO) o mi historial (history)',
    description: 'Nunca incluye los tokens QR: el domiciliario los escanea.',
  })
  @ApiOkResponse({ type: CourierDeliveryPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CourierDeliveriesQueryDto,
  ): Promise<CourierDeliveryPageDto> {
    return this.deliveries.list(user.id, query)
  }

  @Get('deliveries/:orderId')
  @ApiOperation({ summary: 'Un servicio de mi ruta' })
  @ApiOkResponse({ type: CourierDeliveryDto })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND (también si es de otro domiciliario)' })
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
  ): Promise<CourierDeliveryDto> {
    return this.deliveries.detail(user.id, orderId)
  }

  @Post('deliveries/:orderId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Aceptar la asignación',
    description:
      'D-5: antes de aceptar se puede rechazar (POST …/reject); después, ante un problema, se ' +
      'reporta una novedad.',
  })
  @ApiOkResponse({ type: CourierDeliveryDto })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'ASSIGNMENT_NOT_PENDING o DELIVERY_CLOSED' })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
  ): Promise<CourierDeliveryDto> {
    return this.deliveries.accept(user.id, orderId)
  }

  @Post('deliveries/:orderId/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Rechazar una asignación que aún no acepté (D-5)',
    description:
      'Con motivo. El pedido pasa automáticamente al siguiente domiciliario disponible (mismas ' +
      'reglas de la asignación automática, sin los que ya lo rechazaron); si no queda ninguno, ' +
      'queda sin domiciliario y se avisa al superadministrador. Después el pedido ya no aparece en ' +
      'mi ruta. Una asignación ya aceptada no se rechaza: se reporta una novedad.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND (también si es de otro domiciliario)' })
  @ApiConflictResponse({ description: 'ASSIGNMENT_REJECT_NOT_ALLOWED o DELIVERY_CLOSED' })
  async reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: RejectAssignmentDto,
  ): Promise<void> {
    await this.deliveries.reject(user.id, orderId, dto.reason)
  }

  @Post('deliveries/:orderId/navigation')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Registrar que abrí la ruta (evento NAVIGATION_STARTED)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'ASSIGNMENT_NOT_ACCEPTED o DELIVERY_CLOSED' })
  navigation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: NavigationDto,
  ): Promise<void> {
    return this.deliveries.navigationStarted(user.id, orderId, dto.provider)
  }

  @RateLimit('sensitive')
  @Post('deliveries/:orderId/pickup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Recoger con el QR del restaurante (READY → ON_THE_WAY)',
    description: 'Un segundo escaneo no cambia nada (409 PICKUP_ALREADY_VERIFIED).',
  })
  @ApiOkResponse({ type: CourierDeliveryDto })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'ASSIGNMENT_NOT_ACCEPTED, ORDER_NOT_READY_FOR_PICKUP o PICKUP_ALREADY_VERIFIED',
  })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_QR' })
  pickup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: QrScanDto,
  ): Promise<CourierDeliveryDto> {
    return this.deliveries.pickup(user.id, orderId, dto.qr)
  }

  @RateLimit('sensitive')
  @Post('deliveries/:orderId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Entregar con el QR del cliente (ON_THE_WAY → DELIVERED)' })
  @ApiOkResponse({ type: CourierDeliveryDto })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'ORDER_NOT_ON_THE_WAY o DELIVERY_ALREADY_VERIFIED' })
  @ApiUnprocessableEntityResponse({ description: 'INVALID_QR' })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: QrScanDto,
  ): Promise<CourierDeliveryDto> {
    return this.deliveries.complete(user.id, orderId, dto.qr)
  }

  @Post('deliveries/:orderId/fail')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Entrega no completada (ON_THE_WAY → NOT_RECEIVED)',
    description:
      'D-4 (provisional): queda pendiente de revisión del admin. No devuelve inventario, no ' +
      'reembolsa y no liquida.',
  })
  @ApiOkResponse({ type: CourierDeliveryDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'DELIVERY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'DELIVERY_FAIL_NOT_ALLOWED' })
  fail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: FailDeliveryDto,
  ): Promise<CourierDeliveryDto> {
    return this.deliveries.fail(user.id, orderId, dto.reason)
  }

  @Post('incidents')
  @ApiOperation({
    summary: 'Reportar una novedad',
    description: 'Me desconecta (trigger) y deja de asignarme pedidos hasta resolverla.',
  })
  @ApiCreatedResponse({ type: CourierIncidentDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'COURIER_INCIDENT_ALREADY_OPEN' })
  reportIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReportIncidentDto,
  ): Promise<CourierIncidentDto> {
    return this.profiles.reportIncident(user.id, dto)
  }

  @Get('incidents')
  @ApiOperation({ summary: 'Historial de mis novedades, de la más reciente' })
  @ApiOkResponse({ type: CourierIncidentPageDto })
  incidents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQueryDto,
  ): Promise<CourierIncidentPageDto> {
    return this.profiles.incidentHistory(user.id, page)
  }

  @Post('incidents/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Marcar mi novedad como resuelta',
    description: 'Sigo fuera de línea hasta que me conecte.',
  })
  @ApiOkResponse({ type: CourierIncidentDto })
  @ApiNotFoundResponse({ description: 'COURIER_INCIDENT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'COURIER_INCIDENT_RESOLVED' })
  resolveIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', incidentIdPipe) id: string,
  ): Promise<CourierIncidentDto> {
    return this.profiles.resolveIncident(user.id, id)
  }
}
