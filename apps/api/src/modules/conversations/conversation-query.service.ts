import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConversationOrigin, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { narrowTo, numberFilter } from '../auth/number-scope';
import { departmentWhere } from '../auth/department-scope';
import { textSearch } from '../../common/text-search';
import { MESSAGE_INCLUDE, MessagePresenter } from './message-presenter';
import { may, type Viewer } from './conversation-viewer';
import { LIST_INCLUDE, LIVRE, NUMERO_LIVRE, VISAO_LIVRE } from './conversation-selects';

/** Mensagens por página no chat — igual a `PAGINA_MENSAGENS` do front (página menor = começo da conversa). */
export const MESSAGES_PAGE = 50;

/**
 * Leitura da caixa de conversas: lista com abas e busca, contadores, mensagens, histórico do
 * atendimento, contatos para nova conversa e lida/não lida. Saiu do ConversationsService
 * (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class ConversationQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly presenter: MessagePresenter,
  ) {}

  /**
   * Regra de posse:
   *  - `waiting`: sem dono, todo mundo vê.
   *  - `in_progress`: atendente comum vê SÓ as suas; admin vê todas (ou filtra por `assigneeId`).
   *  - `closed`: todos veem.
   * `viewer` decide isso; `assigneeId` explícito (admin) sobrescreve.
   */
  async list(
    tenantId: string,
    viewer: Viewer,
    q: { status?: ConversationStatus; free?: boolean; ticket?: boolean; numberId?: string; departmentId?: string; tagIds?: string[]; search?: string; everywhere?: boolean; origin?: ConversationOrigin; assigneeId?: string; sort?: 'recent' | 'waiting'; cursor?: string; take?: number; closeReasonId?: string; lastOutcome?: 'won' | 'lost' },
  ) {
    // quem vê os atendimentos da equipe é decidido por permissão, não pelo papel: é isso que
    // permite um "atendente líder" enxergar a equipe sem virar gerente
    const isAdmin = may(viewer, 'conversations.view_all');
    // Busca em todas as abas: achar o contato sem saber se está aguardando, em atendimento ou
    // encerrado. Vale o que a pessoa vê nas abas: atendente comum não enxerga o atendimento em
    // andamento de outra pessoa (só os seus e os livres); aguardando e encerrado, todos.
    if (q.everywhere && q.search?.trim()) {
      const visao: Prisma.ConversationWhereInput = isAdmin ? {} : { OR: [{ status: { not: 'in_progress' } }, { assigneeId: viewer.id }, LIVRE] };
      const dept = departmentWhere(viewer, q.departmentId);
      const scoped = narrowTo(viewer, q.numberId);
      const rows = await this.prisma.conversation.findMany({
        where: {
          tenantId,
          number: { deletedAt: null },
          ...(q.ticket && { ticketExempt: false }),
          ...(q.assigneeId && isAdmin && { assigneeId: q.assigneeId === 'none' ? null : q.assigneeId }),
          ...(q.origin && { origin: q.origin }),
          ...(scoped === null ? { numberId: '-' } : scoped !== undefined ? { numberId: scoped } : {}),
          AND: [visao, ...(dept ? [dept] : [])],
          ...(q.tagIds?.length && { OR: [{ tags: { some: { tagId: { in: q.tagIds } } } }, { contact: { tags: { some: { tagId: { in: q.tagIds } } } } }] }),
          contact: textSearch(q.search),
          ...(q.lastOutcome && { lastCloseOutcome: q.lastOutcome }),
          ...(q.closeReasonId && { lastCloseReasonId: q.closeReasonId }),
        },
        include: LIST_INCLUDE,
        orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        take: q.take ?? 50,
        ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      });
      return this.comUltimaEnviada(rows.map((r) => this.presenter.presentContact(r)));
    }
    const scoped = narrowTo(viewer, q.numberId);
    // departamento: escopo do usuário ∩ filtro da tela. Vai num AND porque o filtro de tags
    // abaixo também usa OR, e dois OR no mesmo nível se sobrescreveriam
    const dept = departmentWhere(viewer, q.departmentId);
    const ownership: Prisma.ConversationWhereInput =
      q.free ? {} : q.assigneeId && isAdmin ? { assigneeId: q.assigneeId === 'none' ? null : q.assigneeId } : !isAdmin && q.status === 'in_progress' ? { assigneeId: viewer.id } : {};
    // Contato isento (docs/contatos-isentos.md) segue as abas como qualquer atendimento — só fica
    // fora dos relatórios. "Atendendo" mostra também as conversas livres (grupo; e as isentas de
    // antes, abertas sem dono) para responder sem ir ao filtro — sem dono, então fora da regra de
    // posse. Não com filtro de consultor/desfecho (livre não tem nenhum dos dois)
    // "Gera ticket" (filtro da lista) tira os isentos: as livres também saem, porque toda livre é isenta
    const comLivres = !q.free && !q.ticket && q.status === 'in_progress' && !q.assigneeId && !q.lastOutcome && !q.closeReasonId;
    const fila: Prisma.ConversationWhereInput = { ...(q.status && { status: q.status }), ...ownership, NOT: [LIVRE, NUMERO_LIVRE], ...(q.ticket && { ticketExempt: false }) };
    const where: Prisma.ConversationWhereInput = {
      tenantId,
      // número excluído: as conversas ficam guardadas para voltar quando ele for recadastrado
      number: { deletedAt: null },
      // visão "Livres": só os contatos isentos de ticket, em qualquer status (docs/contatos-isentos.md)
      // com as livres, fila OU livre vai no AND abaixo (junto do departamento: dois OR no mesmo nível se sobrescreveriam)
      // número em modo livre (docs/contatos-isentos.md#modo-do-número) entra inteiro, em qualquer
      // status: a tela dele não tem abas, então as encerradas de antes do modo também aparecem
      ...(q.free || comLivres ? {} : fila),
      ...(q.origin && { origin: q.origin }),
      // o número pedido é interseccionado com o escopo do usuário; `null` = pediu um número
      // que ele não opera, e aí a lista vem vazia em vez de ignorar o pedido
      ...(scoped === null ? { numberId: '-' } : scoped !== undefined ? { numberId: scoped } : {}),
      ...((dept || comLivres || q.free) && { AND: [...(q.free ? [VISAO_LIVRE] : []), ...(comLivres ? [{ OR: [fila, LIVRE] }] : []), ...(dept ? [dept] : [])] }),
      // tag da conversa OU tag do contato
      ...(q.tagIds?.length && { OR: [{ tags: { some: { tagId: { in: q.tagIds } } } }, { contact: { tags: { some: { tagId: { in: q.tagIds } } } } }] }),
      // nome/e-mail/telefone do contato, sem acento e por palavras (common/text-search.ts)
      ...(q.search && { contact: textSearch(q.search) }),
      // último encerramento (vale em todas as abas: quem voltou depois de "Não comprou · Achou caro")
      ...(q.lastOutcome && { lastCloseOutcome: q.lastOutcome }),
      ...(q.closeReasonId && { lastCloseReasonId: q.closeReasonId }),
    };
    const rows = await this.prisma.conversation.findMany({
      where,
      include: LIST_INCLUDE,
      // "espera": quem está há mais tempo sem resposta primeiro. `nulls: 'last'` é o que joga
      // as já respondidas para o fim em vez de empilhá-las no topo
      // "Encerradas": quem acabou de encerrar primeiro (`closedAt`). Pela última mensagem, a recém-
      // encerrada podia cair abaixo das 50 primeiras e só "aparecia" depois de outra mensagem
      orderBy:
        q.status === 'closed' && !q.free
          ? [{ closedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]
          : q.sort === 'waiting'
          ? [{ awaitingSince: { sort: 'asc', nulls: 'last' } }, { lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]
          // `nulls: 'last'`: no Postgres o DESC põe nulo PRIMEIRO, e conversa sem mensagem
          // (criada e nunca usada) encabeçava a lista para sempre. `id` desempata: com hora
          // igual (histórico importado em lote) a ordem variava entre páginas e o cursor pulava linha
          : [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      take: q.take ?? 50,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    return this.comUltimaEnviada(rows.map((r) => this.presenter.presentContact(r)));
  }

  /**
   * Ticks da prévia na lista (✓ enviada, ✓✓ entregue, ✓✓ azul lida): status da última mensagem
   * que NÓS mandamos ao contato (nota interna não conta). Antes a lista desenhava ✓✓ azul fixo e
   * toda mensagem parecia lida. Uma consulta só, LATERAL pelo índice (conversationId, createdAt).
   * `lastOutMessageId` deixa o front atualizar o tick quando o status chega pelo socket.
   */
  private async comUltimaEnviada<T extends { id: string; lastMessageDirection: string | null }>(rows: T[]) {
    const ids = rows.filter((r) => r.lastMessageDirection === 'out').map((r) => r.id);
    const ultimas = ids.length
      ? await this.prisma.$queryRaw<{ conversationId: string; id: string; status: string }[]>(Prisma.sql`
          SELECT c.id AS "conversationId", m.id, m.status::text AS status
          FROM unnest(${ids}::text[]) AS c(id)
          CROSS JOIN LATERAL (
            SELECT id, status FROM messages
            WHERE "conversationId" = c.id AND direction = 'out' AND internal = false
            ORDER BY "createdAt" DESC LIMIT 1
          ) m`)
      : [];
    const porConversa = new Map(ultimas.map((u) => [u.conversationId, u]));
    return rows.map((r) => {
      const u = porConversa.get(r.id);
      return { ...r, lastOutMessageId: u?.id ?? null, lastMessageStatus: u?.status ?? null };
    });
  }

  /** Contadores dos três filtros principais (opcionalmente por número e departamento). */
  async counts(tenantId: string, viewer: Viewer, numberId?: string, departmentId?: string, onlyTickets = false) {
    const scoped = narrowTo(viewer, numberId);
    const dept = departmentWhere(viewer, departmentId);
    const escopo: Prisma.ConversationWhereInput = { tenantId, number: { deletedAt: null }, ...(scoped === null ? { numberId: '-' } : scoped !== undefined ? { numberId: scoped } : {}), ...dept };
    // conversa livre (grupo, aberta sem dono) não é fila: conta só na aba "Livres". Contato
    // isento conta nas abas como qualquer atendimento (relatório é que não o vê)
    // com o filtro "Gera ticket", as abas contam só quem abre atendimento
    const base: Prisma.ConversationWhereInput = { ...escopo, NOT: [LIVRE, NUMERO_LIVRE], ...(onlyTickets && { ticketExempt: false }) };
    const [waiting, closed, mine, all, free] = await Promise.all([
      this.prisma.conversation.count({ where: { ...base, status: 'waiting' } }),
      this.prisma.conversation.count({ where: { ...base, status: 'closed' } }),
      this.prisma.conversation.count({ where: { ...base, status: 'in_progress', assigneeId: viewer.id } }),
      this.prisma.conversation.count({ where: { ...base, status: 'in_progress' } }),
      this.prisma.conversation.count({ where: { ...escopo, AND: [VISAO_LIVRE] } }),
    ]);
    // atendente comum conta só as suas em atendimento; admin conta todas
    return { waiting, in_progress: may(viewer, 'conversations.view_all') ? all : mine, closed, in_progress_mine: mine, in_progress_all: all, free };
  }

  /**
   * Mensagens de UM atendimento, em ordem: depois de `after` (o encerramento anterior; null =
   * desde o começo) até `until` (este encerramento). Teto de 1000 — atendimento maior que isso
   * a auditoria mostra o início e avisa.
   */
  async messagesInWindow(tenantId: string, conversationId: string, after: Date | null, until: Date) {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, conversation: { tenantId }, createdAt: { ...(after && { gt: after }), lte: until } },
      orderBy: [{ createdAt: 'asc' }, { queueSeq: 'asc' }],
      take: 1000,
      include: MESSAGE_INCLUDE,
    });
    return rows.map((m) => this.presenter.present(m));
  }

  async messages(tenantId: string, conversationId: string, cursor?: string, take = MESSAGES_PAGE) {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, conversation: { tenantId } },
      // o horário vem do WhatsApp em segundos: no mesmo segundo, desempata pela ordem de chegada
      // (sem isso o banco devolvia empatadas em qualquer ordem e a paginação podia pular/repetir)
      orderBy: [{ createdAt: 'desc' }, { queueSeq: 'desc' }],
      take,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      include: MESSAGE_INCLUDE,
    });
    return rows.map((m) => this.presenter.present(m));
  }

  /** Linha do tempo do atendimento, do mais recente para o mais antigo. */
  async events(tenantId: string, conversationId: string) {
    await this.prisma.conversation.findFirstOrThrow({ where: { id: conversationId, tenantId }, select: { id: true } });
    return this.prisma.conversationEvent.findMany({
      where: { conversationId, tenantId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { actor: { select: { id: true, name: true } }, target: { select: { id: true, name: true } } },
    });
  }

  /**
   * Quem dá para chamar no "Nova conversa": contatos da base (por nome ou telefone) e, em
   * seguida, nomes da agenda do aparelho (`phonebook_entries`, sincronizada da Evolution) que
   * ainda não são contato. Usuário restrito a números/departamentos só vê contato que já falou
   * por eles, e só a agenda dos números que opera — a busca não pode furar o escopo da lista.
   */
  /**
   * Tela Contatos: a base que a pessoa enxerga (mesma régua do "Iniciar conversa": conversou por
   * um número dela, num departamento que ela vê), com busca e a conversa mais recente de cada um
   * — é o que a ação "Abrir conversa" usa. Paginada por `cursor` (id do último da página).
   */
  async listContacts(tenantId: string, viewer: Viewer, q: { search?: string; cursor?: string; take?: number }) {
    const take = Math.min(100, Math.max(1, q.take ?? 50));
    const numeros = numberFilter(viewer);
    const dept = departmentWhere(viewer);
    const escopo = { ...(numeros && { numberId: numeros }), ...dept };
    const rows = await this.prisma.contact.findMany({
      where: { tenantId, isGroup: false, ...(q.search?.trim() ? textSearch(q.search) : {}), ...((numeros || dept) && { conversations: { some: escopo } }) },
      select: {
        id: true, name: true, phone: true, avatarUrl: true, email: true, document: true, address: true, note1: true, note2: true, optOutAt: true, waInvalidAt: true,
        tags: { select: { tag: true } },
        conversations: {
          where: escopo, orderBy: { lastMessageAt: 'desc' }, take: 1,
          select: { id: true, status: true, lastMessageAt: true, number: { select: { id: true, label: true } }, assignee: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ name: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: take + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    const items = rows.slice(0, take).map(({ conversations, ...c }) => ({ ...this.presenter.presentContact({ contact: c }).contact, lastConversation: conversations[0] ?? null }));
    return { items, nextCursor: rows.length > take ? items[items.length - 1].id : null };
  }

  async startCandidates(tenantId: string, viewer: Viewer, q: string) {
    if (q.trim().length < 2) return { contacts: [], phonebook: [] };
    const match = textSearch(q);
    const numeros = numberFilter(viewer);
    const dept = departmentWhere(viewer);
    const contacts = await this.prisma.contact.findMany({
      where: { tenantId, ...match, ...((numeros || dept) && { conversations: { some: { ...(numeros && { numberId: numeros }), ...dept } } }) },
      select: { id: true, name: true, phone: true, avatarUrl: true },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    });
    const agenda = await this.prisma.phonebookEntry.findMany({
      where: { tenantId, ...match, ...(numeros && { numberId: numeros }) },
      select: { phone: true, name: true, numberId: true },
      orderBy: { name: 'asc' },
      take: 20,
    });
    // quem já é contato aparece como contato (com histórico), não como linha da agenda
    const jaContato = new Set((await this.prisma.contact.findMany({ where: { tenantId, phone: { in: agenda.map((a) => a.phone) } }, select: { phone: true } })).map((c) => c.phone));
    const vistos = new Set<string>();
    const phonebook = agenda.filter((a) => !jaContato.has(a.phone) && !vistos.has(a.phone) && vistos.add(a.phone)).slice(0, 8);
    return { contacts: contacts.map((c) => this.presenter.presentContact({ contact: c }).contact), phonebook };
  }

  async markRead(tenantId: string, id: string) {
    return this.prisma.conversation.update({ where: { id, tenantId }, data: { unreadCount: 0 } });
  }

  /**
   * "Marcar como não lida", como no WhatsApp: lembrete do atendente para voltar à conversa.
   *
   * Sem `messageId`, a conversa fica com ao menos 1 não lida (as que já havia continuam).
   * Com `messageId`, conta como não lido tudo o que o contato mandou dali em diante — a
   * mesma regra do recibo de leitura do celular (`InboundService.lidaNoCelular`), só que no
   * sentido inverso. Nunca menos de 1: marcar numa mensagem nossa ainda deixa o aviso.
   *
   * Só mexe no painel: o contato não fica sabendo (o recibo azul que já saiu não volta).
   */
  async markUnread(tenantId: string, id: string, messageId?: string) {
    const atual = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { unreadCount: true } });
    if (!atual) throw new NotFoundException('Conversa não encontrada');
    let unreadCount = Math.max(atual.unreadCount, 1);
    if (messageId) {
      const m = await this.prisma.message.findFirst({ where: { id: messageId, conversationId: id }, select: { createdAt: true } });
      if (!m) throw new NotFoundException('Mensagem não encontrada');
      const desde = await this.prisma.message.count({ where: { conversationId: id, direction: 'in', createdAt: { gte: m.createdAt } } });
      unreadCount = Math.max(desde, 1);
    }
    const conv = await this.prisma.conversation.update({ where: { id, tenantId }, data: { unreadCount } });
    // os outros atendentes veem o badge voltar na hora
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }
}
