import { Body, Controller, Delete, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { SaveOwnKeyDto } from './ai-own-key.dto';
import { AiOwnKeyService } from './ai-own-key';

/** Quem mexe na chave é quem cuida da conta e do pagamento: `billing.manage`. */
@Controller('ai/own-key')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, FeatureGuard)
@RequirePermission('billing.manage')
export class AiOwnKeyController {
  constructor(private readonly keys: AiOwnKeyService) {}

  @Get()
  status(@CurrentUser() u: AuthUser) {
    return this.keys.status(u.tenantId);
  }

  @Get('usage')
  usage(@CurrentUser() u: AuthUser) {
    return this.keys.todayUsage(u.tenantId);
  }

  @Put()
  @RequireFeature('ai_own_key')
  save(@CurrentUser() u: AuthUser, @Body() dto: SaveOwnKeyDto) {
    return this.keys.save(u.tenantId, u.id, dto);
  }

  /** Apagar é liberado mesmo sem o recurso: o cliente sempre pode tirar a chave dele daqui. */
  @Delete()
  remove(@CurrentUser() u: AuthUser) {
    return this.keys.remove(u.tenantId);
  }
}
