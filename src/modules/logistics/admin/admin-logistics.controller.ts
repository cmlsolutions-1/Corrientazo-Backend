import {
  Body,
  Controller,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { OrderingErrors } from '../../ordering/ordering.errors.js'
import {
  AdminCourierDto,
  AdminCourierPageDto,
  AdminCouriersQueryDto,
  AdminOrderDeliveryDto,
  AssignCourierDto,
  AssignmentRejectionDto,
  CourierCompanyDto,
  CourierCompanyPageDto,
  CreateCourierCompanyDto,
  CreateCourierDto,
  DeliveryFailureDto,
  DeliveryFailurePageDto,
  DeliveryFailuresQueryDto,
  ResolveDeliveryFailureDto,
  UpdateCourierCompanyDto,
  UpdateCourierDto,
} from '../dto/admin-logistics.dto.js'
import { LogisticsErrors } from '../logistics.errors.js'
import { CourierAdminService } from './courier-admin.service.js'
import { CourierAssignmentService } from './courier-assignment.service.js'
import { DeliveryFailuresService } from './delivery-failures.service.js'

const uuid = (error: () => Error) => new ParseUUIDPipe({ exceptionFactory: error })
const companyIdPipe = uuid(() => LogisticsErrors.companyNotFound())
const courierIdPipe = uuid(() => LogisticsErrors.courierNotFound())
const orderIdPipe = uuid(() => OrderingErrors.orderNotFound())

@ApiTags('admin: logística')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminLogisticsController {
  constructor(
    private readonly admin: CourierAdminService,
    private readonly assignments: CourierAssignmentService,
    private readonly failures: DeliveryFailuresService,
  ) {}

  // ---- Empresas ----

  @Get('courier-companies')
  @ApiOperation({ summary: 'Empresas de domiciliarios' })
  @ApiOkResponse({ type: CourierCompanyPageDto })
  listCompanies(@Query() page: PageQueryDto): Promise<CourierCompanyPageDto> {
    return this.admin.listCompanies(page)
  }

  @Post('courier-companies')
  @ApiOperation({ summary: 'Crear una empresa de domiciliarios' })
  @ApiCreatedResponse({ type: CourierCompanyDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiConflictResponse({ description: 'COURIER_COMPANY_NAME_TAKEN o COURIER_COMPANY_TAX_ID_TAKEN' })
  createCompany(@Body() dto: CreateCourierCompanyDto): Promise<CourierCompanyDto> {
    return this.admin.createCompany(dto)
  }

  @Patch('courier-companies/:id')
  @ApiOperation({ summary: 'Editar, activar o desactivar una empresa' })
  @ApiOkResponse({ type: CourierCompanyDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'COURIER_COMPANY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'COURIER_COMPANY_NAME_TAKEN o COURIER_COMPANY_TAX_ID_TAKEN' })
  updateCompany(
    @Param('id', companyIdPipe) id: string,
    @Body() dto: UpdateCourierCompanyDto,
  ): Promise<CourierCompanyDto> {
    return this.admin.updateCompany(id, dto)
  }

  // ---- Domiciliarios ----

  @Get('couriers')
  @ApiOperation({ summary: 'Domiciliarios, con su carga y su novedad abierta' })
  @ApiOkResponse({ type: AdminCourierPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  listCouriers(@Query() query: AdminCouriersQueryDto): Promise<AdminCourierPageDto> {
    return this.admin.listCouriers(query)
  }

  @Get('couriers/:id')
  @ApiOperation({ summary: 'Un domiciliario' })
  @ApiOkResponse({ type: AdminCourierDto })
  @ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND' })
  courier(@Param('id', courierIdPipe) id: string): Promise<AdminCourierDto> {
    return this.admin.courier(id)
  }

  @Post('couriers')
  @ApiOperation({
    summary: 'Dar de alta un domiciliario',
    description:
      'Crea el usuario COURIER sin contraseña y le envía la invitación para fijarla (Fase 1). ' +
      'El teléfono es obligatorio y la empresa sale de la lista (hallazgo 47). Nace fuera de línea.',
  })
  @ApiCreatedResponse({ type: AdminCourierDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'COURIER_COMPANY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  @ApiUnprocessableEntityResponse({ description: 'CITY_NOT_FOUND' })
  createCourier(@Body() dto: CreateCourierDto): Promise<AdminCourierDto> {
    return this.admin.createCourier(dto)
  }

  @Patch('couriers/:id')
  @ApiOperation({ summary: 'Editar un domiciliario o conectarlo/desconectarlo' })
  @ApiOkResponse({ type: AdminCourierDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND o COURIER_COMPANY_NOT_FOUND' })
  @ApiConflictResponse({ description: 'COURIER_INCIDENT_OPEN al conectar con una novedad' })
  updateCourier(
    @Param('id', courierIdPipe) id: string,
    @Body() dto: UpdateCourierDto,
  ): Promise<AdminCourierDto> {
    return this.admin.updateCourier(id, dto)
  }

  // ---- Asignación ----

  @Put('orders/:id/courier')
  @ApiOperation({
    summary: 'Asignar, retirar (null) o reasignar el domiciliario de un pedido',
    description:
      'No con el pedido EN_CAMINO o terminado. D-8 (provisional): 409 si el domiciliario está ' +
      'fuera de línea, tiene una novedad abierta o es de otra ciudad. Recalcula la comisión.',
  })
  @ApiOkResponse({ type: AdminOrderDeliveryDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND o COURIER_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'ASSIGNMENT_LOCKED, COURIER_UNAVAILABLE, COURIER_HAS_INCIDENT, COURIER_OTHER_CITY, ' +
      'COMMISSION_BELOW_DISCOUNT o DELIVERY_MISSING',
  })
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', orderIdPipe) id: string,
    @Body() dto: AssignCourierDto,
  ): Promise<AdminOrderDeliveryDto> {
    return this.assignments.assign(id, dto.courierId, user.id)
  }

  @Get('orders/:id/assignment-rejections')
  @ApiOperation({
    summary: 'Rechazos de asignación de un pedido (D-5)',
    description: 'Quién rechazó, cuándo y por qué, del más antiguo al más reciente.',
  })
  @ApiOkResponse({ type: AssignmentRejectionDto, isArray: true })
  @ApiNotFoundResponse({ description: 'ORDER_NOT_FOUND' })
  assignmentRejections(@Param('id', orderIdPipe) id: string): Promise<AssignmentRejectionDto[]> {
    return this.assignments.rejections(id)
  }

  // ---- Entregas no completadas (D-4) ----

  @Get('delivery-failures')
  @ApiOperation({
    summary: 'Casos NO_RECIBIDO (OPEN: pendientes de revisión, del más antiguo)',
  })
  @ApiOkResponse({ type: DeliveryFailurePageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  listFailures(@Query() query: DeliveryFailuresQueryDto): Promise<DeliveryFailurePageDto> {
    return this.failures.list(query)
  }

  @Post('delivery-failures/:orderId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Marcar revisado un caso NO_RECIBIDO',
    description:
      'D-4 (provisional): solo registra la nota y quién lo revisó. No reembolsa, no devuelve ' +
      'inventario ni liquida (Fases 7 y 8).',
  })
  @ApiOkResponse({ type: DeliveryFailureDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ description: 'DELIVERY_FAILURE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'DELIVERY_FAILURE_RESOLVED' })
  resolveFailure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body() dto: ResolveDeliveryFailureDto,
  ): Promise<DeliveryFailureDto> {
    return this.failures.resolve(orderId, dto.note, user.id)
  }
}
