import { Body, Controller, Delete, Get, Param, Patch, Put, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { PixKeyDto, ReorderPixKeysDto } from './pix-keys.dto';
import { PixKeysService } from './pix-keys.service';

/**
 * Chaves Pix da empresa, enviadas pelo painel do chat (docs/07-api.md). Listar é livre para a
 * equipe (o painel precisa); cadastrar/editar/excluir: `quick_replies.manage`.
 */
@Controller('tenants/me/pix-keys')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard)
export class PixKeysController {
  constructor(private readonly svc: PixKeysService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('quick_replies.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: PixKeyDto) {
    return this.svc.create(u, dto);
  }

  @Patch('reorder')
  @RequirePermission('quick_replies.manage')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderPixKeysDto) {
    return this.svc.reorder(u, dto);
  }

  @Put(':id')
  @RequirePermission('quick_replies.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PixKeyDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('quick_replies.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}
