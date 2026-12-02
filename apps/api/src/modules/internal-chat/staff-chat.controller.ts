import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { OpenDto, PageQuery, SendDto } from './staff-chat.dto';
import { StaffChatService } from './staff-chat.service';

/**
 * Chat da equipe do suporte (docs/chat-interno.md#equipe-do-suporte): os donos do sistema
 * conversando entre si, sem passar pelo canal de atendimento de um cliente. Canal fixo
 * **Equipe do suporte** com todo super_admin ativo (quem vira super_admin já entra) e conversa
 * direta por par. Mesmo formato de lista/mensagem do chat interno: o widget reaproveita a tela.
 */
@Controller('super-admin/staff')
@UseGuards(JwtAuthGuard, RolesGuard)
@NoTenantOk()
@Roles('super_admin')
export class StaffChatController {
  constructor(private readonly svc: StaffChatService) {}

  @Get('users')
  users(@CurrentUser() u: AuthUser) {
    return this.svc.users(u);
  }

  @Get('chats')
  chats(@CurrentUser() u: AuthUser) {
    return this.svc.chats(u);
  }

  @Post('chats')
  open(@CurrentUser() u: AuthUser, @Body() dto: OpenDto) {
    return this.svc.open(u, dto);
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
}

