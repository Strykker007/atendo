import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { AuditQuery, CreateChatDto, MembersDto, PageQuery, RenameDto, SendDto, SupportListQuery } from './internal-chat.dto';
import { InternalChatService } from './internal-chat.service';
import { SupportService } from './support.service';

/**
 * Chat interno da equipe (docs/chat-interno.md): conversa direta ou em grupo entre membros do
 * mesmo cliente. Fica no banco para sempre — não há apagar nem editar — e quem tem
 * `internal_chat.audit` lê qualquer conversa pela tela de auditoria. Nada daqui vai ao
 * WhatsApp: não passa pela fila de saída nem pelo ledger de uso.
 */
@Controller('internal-chat')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class InternalChatController {
  constructor(private readonly svc: InternalChatService) {}

  @Get('users')
  users(@CurrentUser() u: AuthUser) {
    return this.svc.users(u);
  }

  @Get('chats')
  chats(@CurrentUser() u: AuthUser) {
    return this.svc.chats(u);
  }

  @Post('chats')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateChatDto) {
    return this.svc.create(u, dto);
  }

  @Get('chats/:id/messages')
  messages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) {
    return this.svc.messages(u, id, q);
  }

  @Post('chats/:id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto) {
    return this.svc.send(u, id, dto);
  }

  @Post('chats/:id/read')
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.read(u, id);
  }

  @Post('chats/:id/members')
  addMembers(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MembersDto) {
    return this.svc.addMembers(u, id, dto);
  }

  @Delete('chats/:id/members/:userId')
  removeMember(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.svc.removeMember(u, id, userId);
  }

  @Patch('chats/:id')
  rename(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameDto) {
    return this.svc.rename(u, id, dto);
  }

  @Delete('chats/:id')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }

  @Get('audit/chats')
  @RequirePermission('internal_chat.audit')
  auditChats(@CurrentUser() u: AuthUser, @Query() q: AuditQuery) {
    return this.svc.auditChats(u, q);
  }

  @Get('audit/chats/:id/messages')
  @RequirePermission('internal_chat.audit')
  auditMessages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) {
    return this.svc.auditMessages(u, id, q);
  }
}

/**
 * Lado do dono do sistema no canal de suporte (docs/chat-interno.md#suporte): um canal por
 * cliente, todos numa lista só. Mensagem daqui sai marcada `fromSupport` e chega à equipe
 * inteira do cliente; a do cliente chega ao vivo na sala `owners` (`support_message`).
 */
@Controller('super-admin/support')
@UseGuards(JwtAuthGuard, RolesGuard)
@NoTenantOk()
@Roles('super_admin')
export class SupportController {
  constructor(private readonly svc: SupportService) {}

  @Get('tenants')
  tenants() {
    return this.svc.tenants();
  }

  @Get('chats')
  chats(@CurrentUser() u: AuthUser, @Query() q: SupportListQuery) {
    return this.svc.chats(u, q);
  }

  @Get('counts')
  counts(@CurrentUser() u: AuthUser) {
    return this.svc.counts(u);
  }

  @Post('tickets/:id/assign')
  assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.assign(u, id);
  }

  @Post('tickets/:id/release')
  release(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.release(id);
  }

  @Post('tickets/:id/resolve')
  resolve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.resolve(u, id);
  }

  @Post('tenants/:tenantId/chat')
  open(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.svc.open(tenantId);
  }

  @Get('chats/:id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) {
    return this.svc.messages(id, q);
  }

  @Post('chats/:id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto) {
    return this.svc.send(u, id, dto);
  }

  @Post('chats/:id/read')
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.read(u, id);
  }
}
