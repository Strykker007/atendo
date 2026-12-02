import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CheckoutDto, PlanDto } from './billing.dto';
import { BillingService } from './billing.service';

@Controller('billing')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class BillingController {
  constructor(private readonly svc: BillingService) {}

  @Get('finance')
  @NoTenantOk()
  @Roles('super_admin')
  financeOverview(@Query('months') months?: string) {
    return this.svc.financeOverview(months);
  }

  @Get('plans')
  @NoTenantOk()
  plans(@CurrentUser() user: AuthUser) {
    return this.svc.plans(user);
  }

  @Get('plans/all')
  @NoTenantOk()
  @Roles('super_admin')
  allPlans() {
    return this.svc.allPlans();
  }

  @Post('plans')
  @NoTenantOk()
  @Roles('super_admin')
  createPlan(@Body() dto: PlanDto) {
    return this.svc.createPlan(dto);
  }

  @Patch('plans/:id')
  @NoTenantOk()
  @Roles('super_admin')
  updatePlan(@Param('id') id: string, @Body() dto: PlanDto) {
    return this.svc.updatePlan(id, dto);
  }

  @Delete('plans/:id')
  @NoTenantOk()
  @Roles('super_admin')
  deletePlan(@Param('id') id: string) {
    return this.svc.deletePlan(id);
  }

  @Get('invoices')
  invoices(@CurrentUser() user: AuthUser) {
    return this.svc.invoices(user);
  }

  @Post('checkout')
  @RequirePermission('billing.manage')
  checkout(@CurrentUser() user: AuthUser, @Body() dto: CheckoutDto) {
    return this.svc.checkout(user, dto);
  }

  @Post('portal')
  @RequirePermission('billing.manage')
  portal(@CurrentUser() user: AuthUser) {
    return this.svc.portal(user);
  }

  @Get('margin')
  @NoTenantOk()
  @Roles('super_admin')
  margin(@Query('period') period?: string) {
    return this.svc.margin(period);
  }

  @Post('sync-plans')
  @NoTenantOk()
  @Roles('super_admin')
  syncPlans() {
    return this.svc.syncPlans();
  }

  @Get('usage')
  @NoTenantOk()
  current(@CurrentUser() user: AuthUser) {
    return this.svc.current(user);
  }
}
