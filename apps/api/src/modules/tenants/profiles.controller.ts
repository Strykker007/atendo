import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ProfileDto } from './profiles.dto';
import { ProfilesService } from './profiles.service';

/**
 * Perfis de acesso do cliente. O papel (`Role`) decide só quem é o dono do sistema e qual o
 * ponto de partida; o que vale é o perfil, que o cliente monta como precisa.
 */
@Controller('profiles')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class ProfilesController {
  constructor(private readonly svc: ProfilesService) {}

  @Get('catalog')
  catalog(@CurrentUser() u: AuthUser) {
    return this.svc.catalog(u);
  }

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('profiles.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: ProfileDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  @RequirePermission('profiles.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<ProfileDto>) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('profiles.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}
