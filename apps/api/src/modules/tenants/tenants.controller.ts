import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { NoTenantOk, PartnerOk } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { BulkAgentsDto, CreateAgentDto, CreateTenantDto, DefaultNumbersDto, UpdateAgentDto, UpdateTenantDto } from './tenants.dto';
import { TenantsService } from './tenants.service';

@Controller('tenants')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class TenantsController {
  constructor(private readonly svc: TenantsService) {}

  @Get()
  @NoTenantOk()
  @Roles('super_admin')
  list() {
    return this.svc.list();
  }

  @Patch(':id')
  @NoTenantOk()
  @Roles('super_admin')
  updateTenant(@Param('id') id: string, @Body() dto: UpdateTenantDto) {
    return this.svc.updateTenant(id, dto);
  }

  @Post(':id/impersonate')
  @NoTenantOk()
  @PartnerOk()
  @Roles('super_admin', 'partner')
  impersonate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.impersonate(u, id);
  }

  @Post()
  @NoTenantOk()
  @Roles('super_admin')
  create(@Body() dto: CreateTenantDto) {
    return this.svc.create(dto);
  }

  @Get('me/agents')
  agents(@CurrentUser() u: AuthUser) {
    return this.svc.agents(u);
  }

  @Post('me/agents')
  @RequirePermission('team.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxAgents')
  createAgent(@CurrentUser() u: AuthUser, @Body() dto: CreateAgentDto) {
    return this.svc.createAgent(u, dto);
  }

  @Post('me/agents/bulk')
  @RequirePermission('team.manage')
  createAgentsBulk(@CurrentUser() u: AuthUser, @Body() dto: BulkAgentsDto) {
    return this.svc.createAgentsBulk(u, dto);
  }

  @Post('me/profiles/:id/apply-access')
  @RequirePermission('team.manage')
  applyProfileAccessToAll(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.applyProfileAccessToAll(u, id);
  }

  @Put('me/default-numbers')
  setMyDefaultNumbers(@CurrentUser() u: AuthUser, @Body() dto: DefaultNumbersDto) {
    return this.svc.setMyDefaultNumbers(u, dto);
  }

  @Post('me/agents/:id/resend-invite')
  @RequirePermission('team.manage')
  resendInvite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.resendInvite(u, id);
  }

  @Post('me/agents/:id/invite-link')
  @RequirePermission('team.manage')
  inviteLink(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.inviteLink(u, id);
  }

  @Patch('me/agents/:id')
  @RequirePermission('team.manage')
  updateAgent(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateAgentDto) {
    return this.svc.updateAgent(u, id, dto);
  }
}
