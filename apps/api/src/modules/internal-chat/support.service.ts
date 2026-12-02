import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { ACTIVE_TICKET, TICKET_SELECT, activeTicket, type PresentedTicket } from './support-tickets';
import { PageQuery, SendDto, SupportListQuery } from './internal-chat.dto';
import { PAGE, MESSAGE_INCLUDE, presentTicket, ensureSupportChat, sendSupport, readSupport } from './internal-chat.service';
import { Injectable } from '@nestjs/common';

type SupportChatRow = { id: string; tenantId: string; lastMessageAt: Date | null; lastMessagePreview: string | null; tenant: { name: string } };

/** Regras das rotas de SupportController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /** Clientes para iniciar contato (ativos primeiro). */
  tenants() {
    return this.prisma.tenant.findMany({ select: { id: true, name: true, isActive: true }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  /**
   * Canais de suporte. `view`: `queue` = fila (na ordem de chegada), `mine` = os meus em
   * andamento, `active` = fila + em andamento, `resolved` = encerrados nos últimos 7 dias,
   * `all`/sem view = todo canal com mensagem (mais recentes primeiro). Cada canal vem com o
   * atendimento ativo (ou o último, em `resolved`) e as não lidas por mim.
   */
  async chats(u: AuthUser, q: SupportListQuery) {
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
  async counts(u: AuthUser) {
    const [queue, mine, active] = await Promise.all([
      this.prisma.supportTicket.count({ where: { status: 'open' } }),
      this.prisma.supportTicket.count({ where: { status: 'in_progress', assigneeId: u.id } }),
      this.prisma.supportTicket.count({ where: ACTIVE_TICKET }),
    ]);
    return { queue, mine, active };
  }

  /** Assumir o atendimento (tira da fila, fica comigo). Também "puxa" de outro do suporte. */
  async assign(u: AuthUser, id: string) {
    const me = await this.me(u);
    const t = await this.ticket(id);
    if (t.status === 'resolved') throw new BadRequestException('Este atendimento já foi encerrado.');
    await this.prisma.supportTicket.update({ where: { id }, data: { status: 'in_progress', assigneeId: me.id, assigneeName: me.name } });
    this.gateway.emitSupportChat(t.tenantId, t.chatId);
    return { ok: true };
  }

  /** Devolver para a fila (sem responsável). */
  async release(id: string) {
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
  async resolve(u: AuthUser, id: string) {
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
  async open(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
    if (!t) throw new NotFoundException('Cliente não encontrado');
    const c = await ensureSupportChat(this.prisma, tenantId);
    const row = await this.prisma.internalChat.findUniqueOrThrow({ where: { id: c.id }, select: { id: true, tenantId: true, lastMessageAt: true, lastMessagePreview: true, tenant: { select: { name: true } } } });
    return this.present(row, 0, await activeTicket(this.prisma, c.id));
  }

  async messages(id: string, q: PageQuery) {
    await this.chat(id);
    const rows = await this.prisma.internalMessage.findMany({
      where: { chatId: id, ...(q.before && { createdAt: { lt: new Date(q.before) } }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE,
      include: MESSAGE_INCLUDE,
    });
    return rows.reverse();
  }

  async send(u: AuthUser, id: string, dto: SendDto) {
    const chat = await this.chat(id);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: u.impersonatorId ?? u.id }, select: { id: true, name: true } });
    return sendSupport(this.prisma, this.gateway, chat, me, dto, true);
  }

  async read(u: AuthUser, id: string) {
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
