import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { InviteOwnerDto, LinkDto, PromoteDto } from './system-owners.dto';
import { SystemOwnersService } from './system-owners.service';

/**
 * Donos do sistema (docs/donos-do-sistema.md): quem tem as telas de dono e a equipe do suporte.
 * Dois jeitos de ser dono: `super_admin` sem cliente, ou marcação `isSystemOwner` num usuário de
 * um cliente (continua com o papel e o plano de lá). Só dono mexe aqui; o sistema nunca fica sem
 * dono ativo, e ninguém tira a si mesmo.
 */
@Controller('super-admin/owners')
@UseGuards(JwtAuthGuard, RolesGuard)
@NoTenantOk()
@Roles('super_admin')
export class SystemOwnersController {
  constructor(private readonly svc: SystemOwnersService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Get('candidates')
  candidates(@Query('q') q?: string) {
    return this.svc.candidates(q);
  }

  @Post()
  promote(@Body() dto: PromoteDto) {
    return this.svc.promote(dto);
  }

  @Post('invite')
  invite(@CurrentUser() u: AuthUser, @Body() dto: InviteOwnerDto) {
    return this.svc.invite(u, dto);
  }

  @Post(':id/invite-link')
  inviteLink(@Param('id') id: string) {
    return this.svc.inviteLink(id);
  }

  @Post(':id/link')
  link(@Param('id') id: string, @Body() dto: LinkDto) {
    return this.svc.link(id, dto);
  }

  @Delete(':id/link/:userId')
  unlink(@Param('id') id: string, @Param('userId') userId: string) {
    return this.svc.unlink(id, userId);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}
