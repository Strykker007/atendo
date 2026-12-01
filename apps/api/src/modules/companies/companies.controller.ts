import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { CompanyBillingDto, CompanyDto } from './companies.dto';
import { CompaniesAdminService } from './companies-admin.service';
import { CompaniesSystemAdminService } from './companies-system-admin.service';

/**
 * Empresas/unidades do cliente (docs/empresas.md). Cadastrar, renomear e decidir quais números
 * e quais pessoas pertencem a cada uma é configuração da conta (`settings.manage`); a listagem
 * do seletor (`/companies/mine`) é de todo mundo. Quantas empresas cabem vem do plano
 * (`PlanLimits.maxCompanies`).
 */
@Controller('companies')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CompaniesController {
  constructor(private readonly svc: CompaniesAdminService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Get('mine')
  mine(@CurrentUser() u: AuthUser) {
    return this.svc.mine(u);
  }

  @Post()
  @RequirePermission('settings.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxCompanies')
  create(@CurrentUser() u: AuthUser, @Body() dto: CompanyDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<CompanyDto>) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('settings.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

/**
 * Empresas de qualquer cliente pela conta do dono, sem precisar "Entrar como". O dono **não**
 * esbarra no `maxCompanies` do plano: o limite existe para o autoatendimento do cliente, e é o
 * dono quem decide abrir exceção (a tela avisa quando passa do plano).
 */
@Controller('admin/tenants/:tenantId/companies')
@UseGuards(JwtAuthGuard, RolesGuard)
@NoTenantOk()
@Roles('super_admin')
export class AdminCompaniesController {
  constructor(private readonly svc: CompaniesSystemAdminService) {}

  @Get()
  list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.svc.list(tenantId);
  }

  @Get('options')
  options(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.svc.options(tenantId);
  }

  @Post()
  create(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CompanyDto) {
    return this.svc.create(tenantId, dto);
  }

  @Patch(':id')
  update(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string, @Body() dto: Partial<CompanyDto>) {
    return this.svc.update(tenantId, id, dto);
  }

  @Delete(':id')
  remove(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string) {
    return this.svc.remove(tenantId, id);
  }

  @Put(':id/billing')
  billing(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string, @Body() dto: CompanyBillingDto) {
    return this.svc.billing(tenantId, id, dto);
  }
}
