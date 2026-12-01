import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CreateIgnoredDto, UpdateIgnoredDto } from './ignored-contacts.dto';
import { IgnoredContactsService } from './ignored-contacts.service';

/**
 * Contatos isentos de ticket (docs/contatos-isentos.md). O admin lista telefones — diretoria,
 * fornecedor, o próprio celular da loja — cuja mensagem nunca abre atendimento: entra como chat
 * livre (aba "Livres"), sem fila, sem automação e fora dos relatórios de desempenho.
 */
@Controller('ignored-contacts')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class IgnoredContactsController {
  constructor(private readonly svc: IgnoredContactsService) {}

  @Get()
  @RequirePermission('settings.manage')
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('settings.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateIgnoredDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateIgnoredDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete('contact/:contactId')
  @RequirePermission('settings.manage')
  removeByContact(@CurrentUser() u: AuthUser, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.svc.removeByContact(u, contactId);
  }

  @Delete(':id')
  @RequirePermission('settings.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }
}
