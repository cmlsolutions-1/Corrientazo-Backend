import { Controller, Get, Query } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { type AuthenticatedUser, CurrentUser, Roles } from '../../../common/auth/auth.decorators.js'
import { PageQueryDto } from '../../../common/pagination/page.dto.js'
import { ProviderFinanceDto } from '../dto/provider-finance.dto.js'
import { FinanceReportsService } from './finance-reports.service.js'

const FINANCE_DESCRIPTION =
  'Pedidos con finanzas consolidadas (entrega verificada con QR), con el porcentaje histórico de ' +
  'cada uno; el neto pendiente y el pagado salen de las liquidaciones registradas.'

@ApiTags('restaurante')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol RESTAURANT' })
@Roles('RESTAURANT')
@Controller('restaurant/me/finance')
export class RestaurantFinanceController {
  constructor(private readonly reports: FinanceReportsService) {}

  @Get()
  @ApiOperation({
    summary: 'Mis finanzas: bruto, comisión y neto',
    description: FINANCE_DESCRIPTION,
  })
  @ApiOkResponse({ type: ProviderFinanceDto })
  @ApiNotFoundResponse({ description: 'RESTAURANT_NOT_FOUND si la cuenta no tiene restaurante' })
  finance(
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQueryDto,
  ): Promise<ProviderFinanceDto> {
    return this.reports.restaurantFinance(user.id, page)
  }
}

@ApiTags('domiciliario')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: solo rol COURIER' })
@Roles('COURIER')
@Controller('courier/me/finance')
export class CourierFinanceController {
  constructor(private readonly reports: FinanceReportsService) {}

  @Get()
  @ApiOperation({
    summary: 'Mis finanzas: bruto, comisión y neto',
    description: FINANCE_DESCRIPTION,
  })
  @ApiOkResponse({ type: ProviderFinanceDto })
  @ApiNotFoundResponse({ description: 'COURIER_NOT_FOUND si la cuenta no tiene perfil' })
  finance(
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQueryDto,
  ): Promise<ProviderFinanceDto> {
    return this.reports.courierFinance(user.id, page)
  }
}
