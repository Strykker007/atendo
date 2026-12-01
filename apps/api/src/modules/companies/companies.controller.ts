import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { UsageService } from '../billing/usage.service';
import { CompanyBillingDto, CompanyDto } from './companies.dto';
import { CompaniesService } from './companies.service';

/**
 * Empresas/unidades do cliente (docs/empresas.md). Cadastrar, renomear e decidir quais números
 * e quais pessoas pertencem a cada uma é configuração da conta (`settings.manage`); a listagem
 * do seletor (`/companies/mine`) é de todo mundo. Quantas empresas cabem vem do plano
 * (`PlanLimits.maxCompanies`).
 */
@Controller('companies')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CompaniesController {
  constructor(private readonly prisma: PrismaService, private readonly companies: CompaniesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.companies.list(u.tenantId);
  }

  /** O que o seletor do topo oferece: só as empresas que a pessoa opera. */
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    if (!u.companyIds?.length) return [];
    return this.prisma.company.findMany({ where: { tenantId: u.tenantId, id: { in: u.companyIds }, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }

  @Post()
  @RequirePermission('settings.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxCompanies')
  create(@CurrentUser() u: AuthUser, @Body() dto: CompanyDto) {
    return this.companies.create(u.tenantId, dto);
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<CompanyDto>) {
    return this.companies.update(u.tenantId, id, dto);
  }

  @Delete(':id')
  @RequirePermission('settings.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.companies.remove(u.tenantId, id);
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
  constructor(private readonly prisma: PrismaService, private readonly companies: CompaniesService, private readonly usage: UsageService) {}

  @Get()
  async list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true } });
    return this.companies.list(tenantId);
  }

  /** O que o formulário precisa do cliente: números, equipe e o limite do plano. */
  @Get('options')
  async options(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    const [numbers, users, plan] = await Promise.all([
      this.prisma.whatsAppNumber.findMany({ where: { tenantId, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, label: true, phone: true } }),
      this.prisma.user.findMany({ where: { tenantId, role: { not: 'super_admin' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, isActive: true } }),
      // limite efetivo: com a personalização do dono por cima do plano
      this.usage.limits(tenantId),
    ]);
    return { numbers, users, maxCompanies: plan?.limits.maxCompanies ?? null };
  }

  @Post()
  async create(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() dto: CompanyDto) {
    await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true } });
    return this.companies.create(tenantId, dto);
  }

  @Patch(':id')
  update(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string, @Body() dto: Partial<CompanyDto>) {
    return this.companies.update(tenantId, id, dto);
  }

  @Delete(':id')
  remove(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string) {
    return this.companies.remove(tenantId, id);
  }

  /** Assinatura própria ou herdada do grupo (docs/empresas.md#cobrança). */
  @Put(':id/billing')
  billing(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id') id: string, @Body() dto: CompanyBillingDto) {
    return this.companies.setBilling(tenantId, id, dto);
  }
}
