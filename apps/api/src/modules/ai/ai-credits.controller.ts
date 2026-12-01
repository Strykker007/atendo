import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { AutoUseDto, GrantDto, MarkupDto, PurchaseDto } from './ai-credits.dto';
import { AiCreditsService } from './ai-credits';

/** Quem compra é quem cuida da conta e do pagamento: `billing.manage`. */
@Controller('ai/credits')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@RequirePermission('billing.manage')
export class AiCreditsController {
  constructor(private readonly credits: AiCreditsService) {}

  @Get()
  status(@CurrentUser() u: AuthUser) {
    return this.credits.status(u.tenantId);
  }

  @Put('settings')
  settings(@CurrentUser() u: AuthUser, @Body() dto: AutoUseDto) {
    return this.credits.setAutoUse(u.tenantId, dto.autoUseOnFreeLimit);
  }

  @Post('purchase')
  purchase(@CurrentUser() u: AuthUser, @Body() dto: PurchaseDto) {
    return this.credits.purchase(u.tenantId, u.id, dto.amountBrl, dto.document);
  }

  @Delete('purchase/:id')
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.credits.cancel(u.tenantId, id);
  }
}

/** Painel do dono: margem e lançamentos. */
@Controller('admin/ai-credits')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('super_admin')
export class AiCreditsAdminController {
  constructor(private readonly credits: AiCreditsService) {}

  @Get()
  overview() {
    return this.credits.overview();
  }

  @Put('markup')
  markup(@Body() dto: MarkupDto) {
    return this.credits.setMarkup(Math.round(dto.markupPct));
  }

  @Post('tenants/:tenantId/grant')
  grant(@CurrentUser() u: AuthUser, @Param('tenantId') tenantId: string, @Body() dto: GrantDto) {
    return this.credits.grant(tenantId, u.id, dto.amountBrl, dto.note);
  }
}
