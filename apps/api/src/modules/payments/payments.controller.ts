import { Body, Controller, Delete, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { ConnectDto } from './payments.dto';
import { PaymentGatewayService } from './payments.service';

/** Status é de todos (o modal do orçamento precisa saber se oferece Pix automático); conectar: `settings.manage` + plano. */
@Controller('tenants/me/payment-gateway')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard, FeatureGuard)
export class PaymentGatewayController {
  constructor(private readonly gateway: PaymentGatewayService) {}

  @Get()
  status(@CurrentUser() u: AuthUser) {
    return this.gateway.status(u.tenantId);
  }

  @Put()
  @RequirePermission('settings.manage')
  @RequireFeature('pix_payments')
  connect(@CurrentUser() u: AuthUser, @Body() dto: ConnectDto) {
    return this.gateway.connect(u.tenantId, dto.apiKey, !!dto.sandbox);
  }

  @Delete()
  @RequirePermission('settings.manage')
  disconnect(@CurrentUser() u: AuthUser) {
    return this.gateway.disconnect(u.tenantId);
  }
}
