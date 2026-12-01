import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { ACTIVE_TICKET, TICKET_SELECT, activeTicket, type PresentedTicket } from './support-tickets';
import { AuditQuery, CreateChatDto, MembersDto, PageQuery, RenameDto, SendDto, SupportListQuery } from './internal-chat.dto';
import { InternalChatService, PAGE, MESSAGE_INCLUDE, presentTicket, ensureSupportChat, sendSupport, readSupport } from './internal-chat.service';

type SupportChatRow = { id: string; tenantId: string; lastMessageAt: Date | null; lastMessagePreview: string | null; tenant: { name: string } };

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /** Clientes para iniciar contato (ativos primeiro). */
  @Get('tenants')
  tenants() {
    return this.prisma.tenant.findMany({ select: { id: true, name: true, isActive: true }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  /**
   * Canais de suporte. `view`: `queue` = fila (na ordem de chegada), `mine` = os meus em
   * andamento, `active` = fila + em andamento, `resolved` = encerrados nos últimos 7 dias,
   * `all`/sem view = todo canal com mensagem (mais recentes primeiro). Cada canal vem com o
   * atendimento ativo (ou o último, em `resolved`) e as não lidas por mim.
   */
  @Get('chats')
  async chats(@CurrentUser() u: AuthUser, @Query() q: SupportListQuery) {
    const view = q.view ?? 'all';
    const chatSelect = { id: true, tenantId: true, lastMessageAt: true, lastMessagePreview: true, tenant: { select: { name: true } } } as const;
    let rows: { chat: SupportChatRow; ticket: PresentedTicket | null }[];
    if (view === 'all') {
      const chats = await this.prisma.internalChat.findMany({ where: { isSupport: true, lastMessageAt: { not: null } }, select: chatSelect, orderBy: { lastMessageAt: 'desc' }, take: 200 });
      const ativos = chats.length ? await this.prisma.supportTicket.findMany({ where: { chatId: { in: chats.map((c) => c.id) }, ...ACTIVE_TICKET }, select: { ...TICKET_SELECT, chatId: true } }) : [];
      const porChat = new Map(ativos.map((t) => [t.chatId, t]));
      rows = chats.map((chat) => ({ chat, ticket: porChat.get(chat.id) ?? null }));
    } else {
      const where: Prisma.SupportTicketWhereInput =
        view === 'queue' ? { status: 'open' }
        : view === 'mine' ? { status: 'in_progress', assigneeId: u.id }
        : view === 'active' ? ACTIVE_TICKET
        : { status: 'resolved', resolvedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } };
      const tickets = await this.prisma.supportTicket.findMany({
        where,
        select: { ...TICKET_SELECT, chat: { select: chatSelect } },
        // fila: quem chegou primeiro é atendido primeiro; encerrados: os mais recentes
        orderBy: view === 'resolved' ? { resolvedAt: 'desc' } : { openedAt: 'asc' },
        take: 200,
      });
      // encerrados: um canal pode ter vários no período — fica o último
      const vistos = new Set<string>();
      rows = tickets.filter((t) => !vistos.has(t.chat.id) && vistos.add(t.chat.id)).map(({ chat, ...ticket }) => ({ chat, ticket }));
    }
    const ids = rows.map((r) => r.chat.id);
    const naoLidas = ids.length
      ? await this.prisma.$queryRaw<{ chatId: string; n: number }[]>(Prisma.sql`
          select m."chatId", count(*)::int as n
          from internal_messages m
          left join internal_chat_members cm on cm."chatId" = m."chatId" and cm."userId" = ${u.id}
          where m."chatId" in (${Prisma.join(ids)}) and not m."fromSupport"
            and (cm."lastReadAt" is null or m."createdAt" > cm."lastReadAt")
          group by 1`)
      : [];
    const unread = new Map(naoLidas.map((r) => [r.chatId, Number(r.n)]));
    return rows.map((r) => this.present(r.chat, unread.get(r.chat.id) ?? 0, r.ticket));
  }

  /** Contadores das abas da fila (badge do widget). */
  @Get('counts')
  async counts(@CurrentUser() u: AuthUser) {
    const [queue, mine, active] = await Promise.all([
      this.prisma.supportTicket.count({ where: { status: 'open' } }),
      this.prisma.supportTicket.count({ where: { status: 'in_progress', assigneeId: u.id } }),
      this.prisma.supportTicket.count({ where: ACTIVE_TICKET }),
    ]);
    return { queue, mine, active };
  }

  /** Assumir o atendimento (tira da fila, fica comigo). Também "puxa" de outro do suporte. */
  @Post('tickets/:id/assign')
  async assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const me = await this.me(u);
    const t = await this.ticket(id);
    if (t.status === 'resolved') throw new BadRequestException('Este atendimento já foi encerrado.');
    await this.prisma.supportTicket.update({ where: { id }, data: { status: 'in_progress', assigneeId: me.id, assigneeName: me.name } });
    this.gateway.emitSupportChat(t.tenantId, t.chatId);
    return { ok: true };
  }

  /** Devolver para a fila (sem responsável). */
  @Post('tickets/:id/release')
  async release(@Param('id', ParseUUIDPipe) id: string) {
    const t = await this.ticket(id);
    if (t.status === 'resolved') throw new BadRequestException('Este atendimento já foi encerrado.');
    await this.prisma.supportTicket.update({ where: { id }, data: { status: 'open', assigneeId: null, assigneeName: null } });
    this.gateway.emitSupportChat(t.tenantId, t.chatId);
    return { ok: true };
  }

  /**
   * Encerrar: sai da fila e da lista de ativos, com um aviso no histórico para o cliente. O
   * canal continua (o histórico é permanente); a próxima mensagem do cliente abre outro.
   */
  @Post('tickets/:id/resolve')
  async resolve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const me = await this.me(u);
    const t = await this.ticket(id);
    if (t.status === 'resolved') return { ok: true };
    const agora = new Date();
    const text = `Atendimento #${t.number} encerrado por ${me.name}. Se precisar de algo mais, é só escrever aqui.`;
    const [, message] = await this.prisma.$transaction([
      this.prisma.supportTicket.update({ where: { id }, data: { status: 'resolved', resolvedAt: agora, resolvedByName: me.name, ...(!t.assigneeId && { assigneeId: me.id, assigneeName: me.name }) } }),
      this.prisma.internalMessage.create({ data: { tenantId: t.tenantId, chatId: t.chatId, authorId: me.id, authorName: me.name, text, system: true, fromSupport: true, createdAt: agora }, include: MESSAGE_INCLUDE }),
      this.prisma.internalChat.update({ where: { id: t.chatId }, data: { lastMessageAt: agora, lastMessagePreview: text.slice(0, 140) } }),
    ]);
    this.gateway.emitSupportMessage(t.tenantId, message);
    this.gateway.emitSupportChat(t.tenantId, t.chatId);
    return { ok: true };
  }

  /** Abre (ou cria) o canal de um cliente — para o suporte puxar a conversa. */
  @Post('tenants/:tenantId/chat')
  async open(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
    if (!t) throw new NotFoundException('Cliente não encontrado');
    const c = await ensureSupportChat(this.prisma, tenantId);
    const row = await this.prisma.internalChat.findUniqueOrThrow({ where: { id: c.id }, select: { id: true, tenantId: true, lastMessageAt: true, lastMessagePreview: true, tenant: { select: { name: true } } } });
    return this.present(row, 0, await activeTicket(this.prisma, c.id));
  }

  @Get('chats/:id/messages')
  async messages(@Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) {
    await this.chat(id);
    const rows = await this.prisma.internalMessage.findMany({
      where: { chatId: id, ...(q.before && { createdAt: { lt: new Date(q.before) } }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE,
      include: MESSAGE_INCLUDE,
    });
    return rows.reverse();
  }

  @Post('chats/:id/messages')
  async send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto) {
    const chat = await this.chat(id);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: u.impersonatorId ?? u.id }, select: { id: true, name: true } });
    return sendSupport(this.prisma, this.gateway, chat, me, dto, true);
  }

  @Post('chats/:id/read')
  async read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.chat(id);
    await readSupport(this.prisma, id, u.impersonatorId ?? u.id);
    return { ok: true };
  }

  private async chat(id: string) {
    const chat = await this.prisma.internalChat.findFirst({ where: { id, isSupport: true }, select: { id: true, tenantId: true } });
    if (!chat) throw new NotFoundException('Canal não encontrado');
    return chat;
  }

  private async ticket(id: string) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id }, select: { ...TICKET_SELECT, tenantId: true, chatId: true } });
    if (!t) throw new NotFoundException('Atendimento não encontrado');
    return t;
  }

  private me(u: AuthUser) {
    return this.prisma.user.findUniqueOrThrow({ where: { id: u.impersonatorId ?? u.id }, select: { id: true, name: true } });
  }

  /** Mesmo formato da lista do chat da equipe: o widget reaproveita a tela. */
  private present(c: SupportChatRow, unread: number, ticket: PresentedTicket | null = null) {
    return { id: c.id, tenantId: c.tenantId, isGroup: false, isSupport: true, name: c.tenant.name, members: [], createdById: null, lastMessageAt: c.lastMessageAt, lastMessagePreview: c.lastMessagePreview, unread, ticket: ticket && presentTicket(ticket) };
  }
}
