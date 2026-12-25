import { Controller, Get, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { Roles } from '../../../common/auth/auth.decorators.js'
import { AdminOrderPageDto, AdminOrdersQueryDto } from './admin-orders.dto.js'
import { AdminOrdersService } from './admin-orders.service.js'

@ApiTags('admin: pedidos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol SUPERADMIN' })
@Roles('SUPERADMIN')
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly orders: AdminOrdersService) {}

  @Get()
  @ApiOperation({ summary: 'Pedidos de la plataforma por restaurante y estado' })
  @ApiOkResponse({ type: AdminOrderPageDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
  list(@Query() query: AdminOrdersQueryDto): Promise<AdminOrderPageDto> {
    return this.orders.list(query)
  }
}
