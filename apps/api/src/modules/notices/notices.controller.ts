import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CreateNoticeDto, UpdateNoticeDto } from './notices.dto';
import { NoticesService } from './notices.service';

/**
 * Avisos globais do dono do sistema (docs/avisos.md). Não são de tenant: valem para todo
 * cliente logado, chegam ao vivo pelo socket (`system_notice`) e ficam no sino enquanto ativos.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class NoticesController {
  constructor(private readonly svc: NoticesService) {}

  @Get('notices/active')
  @NoTenantOk()
  active(@CurrentUser() u: AuthUser) {
    return this.svc.active(u);
  }

  @Get('super-admin/notices')
  @NoTenantOk()
  @Roles('super_admin')
  list() {
    return this.svc.list();
  }

  @Post('super-admin/notices')
  @NoTenantOk()
  @Roles('super_admin')
  create(@Body() dto: CreateNoticeDto) {
    return this.svc.create(dto);
  }

  @Patch('super-admin/notices/:id')
  @NoTenantOk()
  @Roles('super_admin')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNoticeDto) {
    return this.svc.update(id, dto);
  }
}
