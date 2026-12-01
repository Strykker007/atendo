import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CreateGlobalVariableDto, UpdateGlobalVariableDto } from './global-variables.dto';
import { GlobalVariablesService } from './global-variables.service';

/**
 * Variáveis da empresa: valores fixos (chave PIX, horário, link do catálogo) que entram em
 * qualquer texto como `{{global.<key>}}` / `{{<key>}}`. Ver docs/variaveis.md.
 * Listar é livre para a equipe (o menu "Inserir variável" precisa). Criar: `variables.manage` ou
 * `flows.manage` (o "+ Criar nova variável global" do editor de fluxos); editar/excluir só
 * `variables.manage` — mexer numa existente muda o texto de todo lugar que a usa.
 */
@Controller('tenants/me/global-variables')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard)
export class GlobalVariablesController {
  constructor(private readonly svc: GlobalVariablesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('variables.manage', 'flows.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateGlobalVariableDto) {
    return this.svc.create(u, dto);
  }

  @Put(':id')
  @RequirePermission('variables.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateGlobalVariableDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('variables.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

