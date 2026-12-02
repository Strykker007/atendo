import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { CreateAppointmentDto, ProfessionalDto, ServiceDto, SettingsDto, UpdateAppointmentDto, UpdateProfessionalDto, UpdateServiceDto } from './scheduling.dto';
import { SchedulingAdminService } from './scheduling-admin.service';

/** Agendamento — funcionalidade plugável (`features: ['scheduling']`). */
@Controller('scheduling')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, FeatureGuard)
@RequireFeature('scheduling')
export class SchedulingController {
  constructor(private readonly svc: SchedulingAdminService) {}

  @Get('settings')
  settings(@CurrentUser() u: AuthUser) {
    return this.svc.settings(u);
  }

  @Patch('settings')
  @RequirePermission('agenda.manage')
  updateSettings(@CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.svc.updateSettings(u, dto);
  }

  @Get('professionals')
  professionals(@CurrentUser() u: AuthUser) {
    return this.svc.professionals(u);
  }

  @Post('professionals')
  @RequirePermission('agenda.manage')
  createProfessional(@CurrentUser() u: AuthUser, @Body() dto: ProfessionalDto) {
    return this.svc.createProfessional(u, dto);
  }

  @Patch('professionals/:id')
  @RequirePermission('agenda.manage')
  updateProfessional(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateProfessionalDto) {
    return this.svc.updateProfessional(u, id, dto);
  }

  @Get('professionals/:id/usage')
  professionalUsage(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.professionalUsage(u, id);
  }

  @Delete('professionals/:id')
  @RequirePermission('agenda.manage')
  deleteProfessional(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('withHistory') withHistory?: string) {
    return this.svc.deleteProfessional(u, id, withHistory);
  }

  @Get('services')
  services(@CurrentUser() u: AuthUser) {
    return this.svc.services(u);
  }

  @Post('services')
  @RequirePermission('agenda.manage')
  createService(@CurrentUser() u: AuthUser, @Body() dto: ServiceDto) {
    return this.svc.createService(u, dto);
  }

  @Patch('services/:id')
  @RequirePermission('agenda.manage')
  updateService(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateServiceDto) {
    return this.svc.updateService(u, id, dto);
  }

  @Get('services/:id/usage')
  serviceUsage(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.serviceUsage(u, id);
  }

  @Delete('services/:id')
  @RequirePermission('agenda.manage')
  deleteService(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('withHistory') withHistory?: string) {
    return this.svc.deleteService(u, id, withHistory);
  }

  @Get('availability')
  availability(@CurrentUser() u: AuthUser, @Query('professionalId') professionalId: string, @Query('serviceId') serviceId: string, @Query('from') from?: string, @Query('days') days?: string) {
    return this.svc.availability(u, professionalId, serviceId, from, days);
  }

  @Get('appointments')
  appointments(@CurrentUser() u: AuthUser, @Query('from') from: string, @Query('to') to: string, @Query('professionalId') professionalId?: string, @Query('contactId') contactId?: string) {
    return this.svc.appointments(u, from, to, professionalId, contactId);
  }

  @Post('appointments')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateAppointmentDto) {
    return this.svc.create(u, dto);
  }

  @Patch('appointments/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateAppointmentDto) {
    return this.svc.update(u, id, dto);
  }

  @Get('contacts/:contactId')
  contactCard(@CurrentUser() u: AuthUser, @Param('contactId') contactId: string) {
    return this.svc.contactCard(u, contactId);
  }
}
