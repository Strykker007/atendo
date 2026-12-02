import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import type { Conversation, ConversationEventType, ConversationOrigin, ConversationOutcome, ConversationStatus } from '@prisma/client';
import { CloseReasonsService } from '../close-reasons/close-reasons.module';
import { AuditService } from '../audit/audit.module';
import { DELETED_MESSAGE_LABEL, MESSAGE_EDIT_WINDOW_MS, MESSAGE_REVOKE_WINDOW_MS, OWN_MESSAGE_DELETE_WINDOW_MS, PLAN_FEATURE_LABEL, isCpfCnpjLength, messagePreview, resolveSendLimits, type SendLimits } from '@atendo/shared';
import type { DeletedMessageOriginal, MessageContent, MessageReaction, MessageTemplate, OutboundMessage, QuotedRef, TemplateChoice, TemplateValues } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { StorageService } from '../../common/storage/storage.service';
import type { Message, MessageDirection, MessageType } from '@prisma/client';
import { ConversationsGateway } from './conversations.gateway';
import { QUEUE_OUTBOUND, type OutboundJob } from '../whatsapp/queues';
import { enqueueOutbound, promoteNext, removeOutboundJob, requeueSeq } from '../whatsapp/send-queue';
import type { Permission } from '@atendo/shared';
import { canUseNumber, narrowTo, numberFilter } from '../auth/number-scope';
import { buildTemplateSend } from '../whatsapp/templates';
import { phoneVariants } from './phone-variants';
import { canSeeDepartment, departmentWhere } from '../auth/department-scope';
import { BOT_PAUSE_CLEAR } from './bot-pause';
import { InterpolationService } from '../../common/interpolation/interpolation.service';
import { foldSearch, textSearch } from '../../common/text-search';
import { interpolate } from '../flows/answer';
import { spin } from './spin';
import { COLD_UNOFFICIAL_MESSAGE, claimColdContact, coldQuota, coldQuotaMessage, hasColdSlot, isWarm } from './cold-send';
import { RedisService } from '../../common/redis/redis.service';
import { conflictMap, resolveConflicts } from '../tags/conflicts';
import { buildTransferMessage, DEFAULT_DEPARTMENT_TRANSFER_TEXT, DEFAULT_TRANSFER_TEXT, type TransferVars } from './transfer-message';
import { buildCloseMessage, DEFAULT_CLOSE_TEXT } from './close-message';
import { canReceiveTransfer } from './transfer-scope';
import { PermissionsService } from '../auth/permissions.service';
import { conversationMode } from '../ignored-contacts/ignored-contacts';
import type { Principal } from '../auth/permissions';
import { clip } from '../../common/clip';
import { dedupeStickers, outboundMediaType } from './sticker';
import { channelConversation, channelIdOf, lastInboundOn, type ChannelFields } from './channel';

/**
 * Quem está pedindo. `permissions` vem do JwtAuthGuard; o papel fica só para o dono do
 * sistema, que dá suporte entrando como o cliente e não tem perfil neste tenant.
 */
/** Consulta "este telefone tem WhatsApp?" no provider do número (null = não sabe). */
type PhoneCheck = (numberId: string, phone: string) => Promise<boolean | null>;
type Viewer = { id: string; role: string; permissions?: readonly Permission[]; numberIds?: readonly string[]; departmentIds?: readonly string[] };

/** O que a lista e o cabeçalho do chat mostram do departamento (etiqueta com cor). */
export const DEPARTMENT_SELECT = { id: true, name: true, color: true, isActive: true } as const;
/**
 * Vagas de contato frio por dia no número QR: o `coldPerDay` que o dono ajustou, senão o padrão.
 * `0` = trava desligada: vaga sem fim, mas a vaga continua sendo registrada (`hasColdSlot` do fluxo).
 */
const coldPerDay = (sendLimits: Prisma.JsonValue | null | undefined) => resolveSendLimits('evolution', sendLimits as Partial<SendLimits> | null).coldPerDay || Number.MAX_SAFE_INTEGER;
const may = (v: Viewer, p: Permission) => v.role === 'super_admin' || !!v.permissions?.includes(p);
/**
 * Conversa livre: aberta e sem dono, fora da fila — o grupo (docs/grupos.md) e as de contato isento
 * marcadas antes de o isento passar a seguir a fila. Contato isento hoje é atendimento comum, só
 * fora dos relatórios (docs/contatos-isentos.md).
 */
export const LIVRE = { ticketExempt: true, status: 'in_progress', assigneeId: null } satisfies Prisma.ConversationWhereInput;
/** o que a lista de conversas traz de cada linha (abas, busca em todas as abas e conversa aberta) */
const LIST_INCLUDE = { contact: { include: { tags: { include: { tag: true } } } }, tags: { include: { tag: true } }, assignee: { select: { id: true, name: true } }, botPausedBy: { select: { id: true, name: true } }, department: { select: DEPARTMENT_SELECT }, number: { select: { id: true, label: true, phone: true, color: true, provider: true, status: true } }, lastCloseReason: { select: { id: true, name: true, color: true } }, budgets: { where: { status: 'PAID', closeEventId: null }, select: { id: true, totalValue: true, paidAt: true } } } satisfies Prisma.ConversationInclude;
/** quantas figurinhas o seletor mostra */
const STICKERS_RECENT_MAX = 60;
/** Conversa de número em modo livre (docs/contatos-isentos.md#modo-do-número): fora das abas da fila. */
const NUMERO_LIVRE = { number: { attendanceMode: { in: ['free', 'free_reported'] } } } satisfies Prisma.ConversationWhereInput;
/** Visão "Conversas livres": contatos isentos e tudo dos números em modo livre. */
const VISAO_LIVRE = { OR: [{ ticketExempt: true }, NUMERO_LIVRE] } satisfies Prisma.ConversationWhereInput;
const ehLivre = (c: { ticketExempt: boolean; status: string; assigneeId: string | null }) => c.ticketExempt && c.status === 'in_progress' && !c.assigneeId;


const META_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Valores de um template escolhido (tela ou config salva): variáveis, botões e arquivo do cabeçalho. */
export type TemplateValuesInput = Pick<TemplateChoice, 'header' | 'body' | 'buttons' | 'headerMediaKey' | 'headerMediaName'>;

/**
 * Template pronto para envio. Com cabeçalho de mídia: `mediaKey`/`media` para o `send` do
 * atendente e `systemMedia` para o `sendAsSystem` (lembrete, transmissão).
 */
export type TemplateOutbound = Omit<OutboundMessage, 'to'> & { mediaKey?: string; systemMedia?: { key: string; type: 'image' | 'video' | 'document'; name?: string } };

/** Assinatura do atendente no formato do painel (`*Nome:*` na 1ª linha); já assinada fica como está. */
export function signText(text: string, name: string): string {
  return /^\*[^*\n]{1,80}?:?\*\n/.test(text) ? text : `*${name.slice(0, 80)}:*\n${text.trim()}`;
}

/** O contato escreveu nas últimas 24h? Fora disso a Meta só aceita template. */
const inMetaWindow = (lastInboundAt: Date | null | undefined) => !!lastInboundAt && Date.now() - lastInboundAt.getTime() < META_WINDOW_MS;

/** O que `present()` precisa para montar `quoted`. Use em todo create/update/find que vai para o navegador. */
export const MESSAGE_INCLUDE = {
  author: { select: { name: true } },
  quotedMessage: {
    select: { id: true, direction: true, type: true, text: true, mediaName: true, content: true, deletedAt: true, senderName: true, author: { select: { name: true } } },
  },
  // quem precisa ler a nota interna e se já leu (vazio em mensagem comum)
  noteReceipts: { select: { userId: true, userName: true, readAt: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.MessageInclude;

export type MessageRow = Message & {
  author?: { name: string } | null;
  noteReceipts?: { userId: string; userName: string; readAt: Date | null }[];
  quotedMessage?: { id: string; direction: MessageDirection; type: MessageType; text: string | null; mediaName: string | null; content: Prisma.JsonValue; deletedAt?: Date | null; senderName?: string | null; author: { name: string } | null } | null;
};

/**
 * Mensagem já pronta para o navegador: é o que sai por HTTP e por socket.
 *
 * `queueSeq` (BigInt) e `raw` ficam de fora de propósito — ver `present()`. O tipo existe
 * para o gateway exigir **isto**, e não a linha do Prisma: enquanto a assinatura aceitava
 * `Message`, qualquer coluna nova entrava no payload sem ninguém decidir.
 */
export type PresentedMessage = Omit<MessageRow, 'queueSeq' | 'raw'> & { quoted: QuotedRef | null; sentFrom: SentFrom | null };

/**
 * De onde saiu uma mensagem enviada sem atendente (`authorId` null): do celular/WhatsApp Web do
 * cliente (o provider manda `source` no eco) ou da automação (robô, fluxo, mensagem automática).
 * Sem isto o relatório chamava de "Automático" o que a portaria respondeu pelo celular.
 */
export type SentFrom = 'phone' | 'web' | 'device' | 'auto';
function sentFromOf(m: Pick<MessageRow, 'direction' | 'internal' | 'authorId' | 'raw'>): SentFrom | null {
  if (m.direction !== 'out' || m.internal || m.authorId) return null;
  const source = (m.raw as { source?: unknown } | null)?.source;
  if (typeof source !== 'string') return 'auto';
  return source === 'web' ? 'web' : source === 'android' || source === 'ios' ? 'phone' : 'device';
}

/** WhatsApp limita o encaminhamento a 5 conversas por vez; seguimos a mesma regra. */
export const FORWARD_MAX_TARGETS = 5;

/**
 * O que fazer para apagar uma mensagem (docs/apagar-mensagens.md). Quem fala com o provider é o
 * controller (como na reação): o service decide, o `NumbersService` executa, `markDeleted` grava.
 */
export interface DeletionPlan {
  messageId: string;
  conversationId: string;
  /** ainda na fila de envio: cancelar em vez de apagar no WhatsApp */
  cancelPending: boolean;
  /** pedir "apagar para todos" ao provider; null = só no painel */
  revoke: { numberId: string; to: string; externalId: string } | null;
  /** por que vai ser apagada só no painel — volta para a tela avisar o atendente */
  notice: string | null;
}

const CANCELED_SEND = 'Envio cancelado: a mensagem foi apagada antes de sair.';
export const DELETE_NOTICE = {
  inbound: 'Mensagem recebida não sai do celular do contato: foi apagada só no painel.',
  expired: 'Passou o prazo do WhatsApp para apagar para todos (cerca de 2 dias): a mensagem foi apagada só no painel e continua no celular do contato.',
  offline: 'O número está desconectado: a mensagem foi apagada só no painel e continua no celular do contato.',
  unsupported: 'A API oficial da Meta não permite apagar mensagens enviadas: a mensagem foi apagada só no painel e continua no celular do contato.',
  refused: (motivo: string) => `O WhatsApp recusou apagar para todos (${motivo}): a mensagem foi apagada só no painel e continua no celular do contato.`,
  alreadySent: 'A mensagem saiu antes do cancelamento: ela chegou ao contato e foi apagada só no painel.',
} as const;

/** Mensagens por página no chat — igual a `PAGINA_MENSAGENS` do front (página menor = começo da conversa). */
export const MESSAGES_PAGE = 50;

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly gateway: ConversationsGateway,
    private readonly storage: StorageService,
    private readonly interpolation: InterpolationService,
    private readonly redis: RedisService,
    private readonly closeReasons: CloseReasonsService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUE_OUTBOUND) private readonly outbound: Queue<OutboundJob>,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * Message.mediaUrl guarda a CHAVE no storage (privada). Antes de sair para o navegador
   * (HTTP ou socket) vira uma URL assinada e temporária.
   */
  present(m: MessageRow): PresentedMessage {
    // `queueSeq` é BigInt e **nada** que fala com o navegador sabe serializar: `JSON.stringify`
    // lança (a listagem virava 500) e o msgpack do adapter Redis também (o emit em tempo real
    // morria dentro do `ingestInbound`). `raw` é o payload cru do provider — não tem por que
    // sair daqui. Os dois ficam de fora explicitamente para o spread não os trazer de volta.
    const { queueSeq: _queueSeq, raw: _raw, ...rest } = m;
    const sentFrom = sentFromOf(m);
    if (m.deletedAt) {
      // Apagada: o original continua no banco (auditoria) e NÃO sai daqui — nem por socket,
      // que vai para a sala do tenant inteiro. Quem tem `conversations.view_deleted` lê por
      // `deletedOriginal()`. Reação e citação também saem: as duas carregam pedaço do conteúdo.
      return { ...rest, text: null, transcript: null, mediaUrl: null, mediaMime: null, mediaName: null, content: null, reactions: null, error: null, quotedId: null, quotedMessageId: null, quotedPreview: null, quotedMediaUrl: null, quotedMediaMime: null, quotedMessage: null, quoted: null, sentFrom };
    }
    const mediaUrl = m.mediaUrl && !m.mediaUrl.startsWith('http') ? this.storage.signedUrl(m.mediaUrl) : m.mediaUrl;
    return { ...rest, mediaUrl, quoted: this.quotedRef(m), sentFrom };
  }

  /**
   * Citação para a bolha. Com a citada no banco, usa os dados dela (e permite scroll-to);
   * sem ela (status/story, mensagem anterior à integração), cai no `quotedPreview` salvo.
   */
  private quotedRef(m: MessageRow): QuotedRef | null {
    if (!m.quotedId) return null;
    const q = m.quotedMessage;
    return {
      messageId: q?.id ?? m.quotedMessageId ?? null,
      externalId: m.quotedId,
      direction: q?.direction ?? null,
      type: q?.type ?? null,
      preview: (q?.deletedAt ? DELETED_MESSAGE_LABEL : q ? messagePreview({ type: q.type, text: q.text, content: q.content as unknown as MessageContent | null, mediaName: q.mediaName }) : m.quotedPreview)?.slice(0, 120) ?? null,
      // enviada pelo painel: nome do atendente. Recebida: quem escreveu no grupo, ou null e o
      // front usa o nome do contato.
      authorName: q?.direction === 'out' ? q.author?.name ?? null : q?.senderName ?? null,
      fromStatus: m.quotedFromStatus,
      mediaUrl: m.quotedMediaUrl ? this.storage.signedUrl(m.quotedMediaUrl) : null,
      mediaType: m.quotedMediaMime ? (m.quotedMediaMime.startsWith('video/') ? 'video' : 'image') : null,
    };
  }

  /**
   * Mesma ideia para a foto do contato: no banco fica a chave, para o navegador vai uma URL
   * assinada. Sem isto o `<img>` receberia a chave crua e não carregaria nada.
   */
  presentContact<T extends { contact?: { avatarUrl?: string | null } | null }>(row: T): T {
    const key = row.contact?.avatarUrl;
    if (!key || key.startsWith('http')) return row;
    return { ...row, contact: { ...row.contact, avatarUrl: this.storage.signedUrl(key) } } as T;
  }

  // ---------- leitura ----------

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
      return rows.map((r) => this.presentContact(r));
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
    return rows.map((r) => this.presentContact(r));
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
   * Assumir atendimento — ATÔMICO: só ganha quem encontra a conversa ainda sem dono
   * (ou já sua). Duas atendentes clicando juntas: a segunda recebe erro com o nome da primeira.
   */
  async claim(tenantId: string, id: string, user: { id: string; role: string }) {
    const r = await this.prisma.conversation.updateMany({
      where: { id, tenantId, status: { not: 'closed' }, OR: [{ assigneeId: null }, { assigneeId: user.id }] },
      data: { assigneeId: user.id, status: 'in_progress' },
    });
    if (r.count === 0) {
      const c = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { assignee: { select: { name: true } } } });
      if (!c) throw new NotFoundException('Conversa não encontrada');
      if (c.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para assumir.');
      throw new ConflictException(`${c.assignee?.name ?? 'Outro atendente'} já assumiu este atendimento.`);
    }
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    await this.registrar({ tenantId, conversationId: id, type: 'claimed', actorId: user.id, toStatus: 'in_progress' });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Assumir o atendimento que está com OUTRA pessoa (`conversations.take_over`, padrão do
   * Administrador — docs/18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa). Devolve
   * `null` quando não é esse caso (sem dono, já é seu, encerrada, isento ou sem permissão) — aí
   * vale o `claim` normal. Não passa pela trava da fila: não está tirando ninguém da fila.
   */
  async takeOver(tenantId: string, id: string, by: Viewer) {
    if (!may(by, 'conversations.take_over')) return null;
    const c = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { assigneeId: true, status: true, ticketExempt: true } });
    if (!c || c.status === 'closed' || !c.assigneeId || c.assigneeId === by.id) return null;
    await this.assertNoBlockingReviews(tenantId, by.id, id);
    const r = await this.prisma.conversation.updateMany({ where: { id, tenantId, assigneeId: c.assigneeId, status: { not: 'closed' } }, data: { assigneeId: by.id, status: 'in_progress' } });
    if (r.count === 0) throw new ConflictException('O atendimento mudou de mãos agora há pouco. Abra a conversa de novo.');
    await this.registrarAssumiu(tenantId, id, by.id, c.assigneeId, c.status, 'pelo botão');
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /** Histórico (e auditoria do atendimento) de quem assumiu a conversa de quem. */
  private async registrarAssumiu(tenantId: string, conversationId: string, byId: string, fromId: string, fromStatus: ConversationStatus, como: string) {
    const anterior = await this.prisma.user.findUnique({ where: { id: fromId }, select: { name: true } });
    await this.registrar({ tenantId, conversationId, type: 'transferred', actorId: byId, targetId: byId, fromStatus, toStatus: 'in_progress', reason: `Assumiu o atendimento de ${anterior?.name ?? 'outra pessoa'} (${como})` });
  }

  /**
   * Trava do feedback (docs/feedback-de-atendimento.md#trava): apontamento do tipo que trava (por
   * padrão, Correção) sem ciência impede assumir OUTRO atendimento. Pegar de volta o que já é seu
   * não trava — a pessoa não pode ficar presa no meio de uma conversa.
   */
  async assertNoBlockingReviews(tenantId: string, userId: string, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { assigneeId: true } });
    if (!conv || conv.assigneeId === userId) return;
    const n = await this.prisma.attendanceReview.count({ where: { tenantId, agentId: userId, blocksClaim: true, acknowledgedAt: null } });
    if (n) throw new ConflictException({ code: 'reviews_pending', message: n === 1 ? 'Você tem um feedback do gestor para dar ciência antes de assumir outro atendimento.' : `Você tem ${n} feedbacks do gestor para dar ciência antes de assumir outro atendimento.` });
  }

  /**
   * Fila de atendimento travada (docs/fila-de-atendimento.md#quem-pode-puxar): com a distribuição
   * automática e "atendente não puxa" ligados, só quem pode transferir qualquer conversa
   * (gerente/admin) tira contato da fila na mão. O atendente recebe pela distribuição.
   */
  async assertQueueAllows(tenantId: string, viewer: Viewer) {
    if (may(viewer, 'conversations.transfer_any')) return;
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { autoDistribute: true, autoDistributeLockClaim: true } });
    if (s?.autoDistribute && s.autoDistributeLockClaim) {
      throw new ForbiddenException('A distribuição é automática: os contatos da fila chegam para você sozinhos, por ordem de chegada e até o limite de atendimentos.');
    }
  }

  /**
   * Fila de atendimento: entrega um contato da fila para a pessoa escolhida. Só se continua na fila
   * (Aguardando, sem dono) — se alguém assumiu no meio, não mexe (devolve false).
   */
  async distributeSystem(tenantId: string, conv: { id: string; contactId: string }, target: { id: string; name: string }, reason: string, note: string) {
    const r = await this.prisma.conversation.updateMany({
      where: { id: conv.id, tenantId, assigneeId: null, status: 'waiting' },
      data: { assigneeId: target.id, status: 'in_progress' },
    });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    await this.registrar({ tenantId, conversationId: conv.id, type: 'transferred', actorId: null, targetId: target.id, fromStatus: 'waiting', toStatus: 'in_progress', reason });
    this.gateway.emitConversation(tenantId, updated);
    const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
    this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: conv.id, contactName: contact?.name || contact?.phone || 'Cliente', byName: 'Fila de atendimento' });
    await this.systemNote(conv.id, note).catch((err) => this.log.warn(`nota da fila não gravada (${conv.id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }

  /** Transferir para outro atendente (admin, ou o próprio dono). */
  async transfer(tenantId: string, id: string, toUserId: string, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (!may(by, 'conversations.transfer_any') && conv.assigneeId !== by.id) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode transferir.');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, tenantId, isActive: true } });
    if (!target) throw new NotFoundException('Atendente não encontrado');
    if (!(await this.canReceive(tenantId, target, conv))) throw new ForbiddenException(`${target.name} não atende pelo número desta conversa. Transfira para alguém da mesma filial ou com acesso a este número.`);
    const updated = await this.prisma.conversation.update({ where: { id }, data: { assigneeId: target.id, status: conv.status === 'closed' ? 'closed' : 'in_progress' } });
    await this.registrar({ tenantId, conversationId: id, type: 'transferred', actorId: by.id, targetId: target.id, fromStatus: conv.status, toStatus: updated.status });
    this.gateway.emitConversation(tenantId, updated);
    if (conv.assigneeId !== target.id) {
      // alerta (som + destaque) só na tela de quem recebeu — e não em quem transferiu para si mesmo
      if (target.id !== by.id) {
        const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
        const autor = await this.prisma.user.findUnique({ where: { id: by.id }, select: { name: true } });
        this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: id, contactName: contact?.name || contact?.phone || 'Cliente', byName: autor?.name ?? null });
      }
      if (updated.status !== 'closed') await this.sendTransferNotice(tenantId, id, { agentName: target.name });
    }
    return updated;
  }

  /** Quem pode receber esta conversa: ativo e com acesso ao número/departamento dela (transfer-scope.ts). */
  async transferTargets(tenantId: string, id: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { numberId: true, departmentId: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    const users = await this.prisma.user.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } });
    const ok = await Promise.all(users.map((u) => this.canReceive(tenantId, u, conv)));
    return users.filter((_, i) => ok[i]).map(({ id, name }) => ({ id, name }));
  }

  /** Dos usuários informados, os que conseguiriam abrir a conversa (mesma régua da transferência). */
  async receiversOf(tenantId: string, conv: { numberId: string; departmentId: string | null }, users: { id: string; role: Principal['role'] }[]) {
    const ok = await Promise.all(users.map((u) => this.canReceive(tenantId, u, conv)));
    return users.filter((_, i) => ok[i]).map((u) => u.id);
  }

  /**
   * Quem pode RECEBER sozinho (fila, redistribuição): quem enxerga a conversa E está na lista de
   * "quem recebe automaticamente" do número (docs/distribuicao-por-numero.md). Número sem lista =
   * todos que enxergam, como antes. A transferência manual continua usando `receiversOf`.
   */
  async autoReceiversOf(tenantId: string, conv: { numberId: string; departmentId: string | null }, users: { id: string; role: Principal['role'] }[]) {
    const lista = await this.numberReceivers(conv.numberId);
    let candidatos = lista ? users.filter((u) => lista.has(u.id)) : users;
    // conversa com departamento: recebe sozinho só quem É do departamento. "Ver todas" (gerente)
    // serve para enxergar e assumir na mão, não para entrar no sorteio de outro setor — mesma régua
    // do bloco Distribuidor. Departamento sem ninguém não restringe (senão ninguém receberia)
    const membros = await this.departmentMembers(conv.departmentId);
    if (membros) candidatos = candidatos.filter((u) => membros.has(u.id));
    return candidatos.length ? this.receiversOf(tenantId, conv, candidatos) : [];
  }

  /** Participantes do departamento; null = sem departamento ou departamento sem ninguém. */
  private async departmentMembers(departmentId: string | null): Promise<Set<string> | null> {
    if (!departmentId) return null;
    const rows = await this.prisma.userDepartment.findMany({ where: { departmentId }, select: { userId: true } });
    return rows.length ? new Set(rows.map((r) => r.userId)) : null;
  }

  /** Lista de quem recebe automaticamente do número; null = sem lista (todos que enxergam). */
  async numberReceivers(numberId: string): Promise<Set<string> | null> {
    const rows = await this.prisma.numberReceiver.findMany({ where: { numberId }, select: { userId: true } });
    return rows.length ? new Set(rows.map((r) => r.userId)) : null;
  }

  /**
   * Redistribuição automática (docs/redistribuicao-automatica.md). Só troca se a conversa continua
   * como foi lida — mesmo dono, mesmo status, contato ainda esperando desde o mesmo momento. Se
   * alguém respondeu, assumiu ou transferiu no meio, não mexe (devolve false).
   * Sem mensagem ao contato: para ele nada mudou além de alguém responder.
   */
  async reassignSystem(
    tenantId: string,
    conv: { id: string; contactId: string; assigneeId: string | null; status: ConversationStatus; awaitingSince: Date },
    target: { id: string; name: string },
    reason: string,
    note: string,
  ) {
    const r = await this.prisma.conversation.updateMany({
      where: { id: conv.id, tenantId, assigneeId: conv.assigneeId, status: conv.status, awaitingSince: conv.awaitingSince },
      data: { assigneeId: target.id, status: 'in_progress' },
    });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    await this.registrar({ tenantId, conversationId: conv.id, type: 'transferred', actorId: null, targetId: target.id, fromStatus: conv.status, toStatus: 'in_progress', reason });
    this.gateway.emitConversation(tenantId, updated);
    const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
    this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: conv.id, contactName: contact?.name || contact?.phone || 'Cliente', byName: 'Redistribuição automática' });
    await this.systemNote(conv.id, note).catch((err) => this.log.warn(`nota da redistribuição não gravada (${conv.id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }

  private async canReceive(tenantId: string, user: { id: string; role: Principal['role'] }, conv: { numberId: string; departmentId: string | null }) {
    const [scope, companyNumbers] = await Promise.all([this.permissions.scope(user), this.permissions.companyNumbers(tenantId)]);
    return canReceiveTransfer({ role: user.role, ...scope }, conv, companyNumbers);
  }

  /**
   * Mensagem automática ao cliente na transferência (Configurações → Transferência). Sai pela
   * fila de saída como mensagem do sistema (quota, janela de 24h da Meta, ledger). Nunca derruba
   * a transferência: número desconectado, fora da janela da Meta ou descadastro só pulam o aviso.
   */
  private async sendTransferNotice(tenantId: string, conversationId: string, vars: TransferVars) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { transferMessageEnabled: true, transferMessageText: true, departmentTransferMessageText: true } });
    if (!s?.transferMessageEnabled) return;
    const department = vars.departmentName !== undefined;
    const text = buildTransferMessage(department ? (s.departmentTransferMessageText ?? DEFAULT_DEPARTMENT_TRANSFER_TEXT) : (s.transferMessageText ?? DEFAULT_TRANSFER_TEXT), vars);
    if (!text) return;
    await this.sendAsSystem(conversationId, text).catch((err) => this.log.warn(`aviso de transferência não enviado (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  /**
   * Aviso ao cliente de que o atendimento foi encerrado (Configurações → Encerramento). Sai com a
   * conversa já encerrada e sem reabrir (`allowClosed`), pela fila de saída (quota, janela de 24h
   * da Meta, ledger). O "ok/obrigado" que vem em resposta cai na carência e não reabre (reopen.ts).
   * Nunca derruba o encerramento: desconectado, fora da janela ou descadastrado só pulam o aviso.
   */
  async sendCloseNotice(tenantId: string, conversationId: string, fallbackAgentId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { closeMessageEnabled: true, closeMessageText: true } });
    if (!s?.closeMessageEnabled) return;
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId, status: 'closed' }, select: { closedAt: true, assigneeId: true } });
    if (!conv?.closedAt) return;
    // {{atendente}}: o dono do atendimento; sem dono, quem encerrou
    const agent = await this.prisma.user.findFirst({ where: { id: conv.assigneeId ?? fallbackAgentId, tenantId }, select: { name: true } });
    const text = buildCloseMessage(s.closeMessageText ?? DEFAULT_CLOSE_TEXT, agent?.name);
    if (!text) return;
    // um aviso por encerramento: repetir a chamada (duplo clique, retry) não manda duas vezes
    await this.sendAsSystem(conversationId, text, undefined, undefined, { allowClosed: true, idempotencyKey: `close-${conversationId}-${conv.closedAt.getTime()}` })
      .catch((err) => this.log.warn(`aviso de encerramento não enviado (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  /**
   * Transferir para outro departamento (ou tirar de departamento, `null`).
   *
   * Vai para a **fila** do departamento: sem dono e em Aguardando — quem atendia normalmente
   * não é do outro departamento, e deixar o atendimento com ele esconderia a conversa de
   * quem deveria pegá-la. Encerrada continua encerrada (só muda o departamento).
   * Mesma regra de quem pode do `release`: o dono, quem tem `transfer_any`, ou qualquer um
   * que veja a conversa enquanto ela está sem dono.
   */
  async setDepartment(tenantId: string, id: string, departmentId: string | null, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { department: { select: { name: true } } } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.assigneeId && conv.assigneeId !== by.id && !may(by, 'conversations.transfer_any')) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode transferir.');
    if ((conv.departmentId ?? null) === departmentId) return this.one(tenantId, id);
    // departamento de outro cliente ou desativado não entra: o id vem do corpo da requisição
    const target = departmentId ? await this.prisma.department.findFirst({ where: { id: departmentId, tenantId, isActive: true }, select: { id: true, name: true } }) : null;
    if (departmentId && !target) throw new NotFoundException('Departamento não encontrado ou desativado');
    const updated = await this.prisma.conversation.update({
      where: { id },
      data: { departmentId: target?.id ?? null, ...(conv.status !== 'closed' && { assigneeId: null, status: 'waiting' }) },
    });
    await this.registrar({ tenantId, conversationId: id, type: 'department_changed', actorId: by.id, fromStatus: conv.status, toStatus: updated.status, reason: departmentChangeReason(conv.department?.name, target?.name) });
    this.gateway.emitConversation(tenantId, updated);
    // tirar de departamento não é transferência para alguém: sem aviso ao cliente
    if (target && updated.status !== 'closed') await this.sendTransferNotice(tenantId, id, { departmentName: target.name });
    return this.one(tenantId, id);
  }

  /**
   * Mesma troca feita pelo fluxo (bloco Distribuidor/Ação). Não mexe em dono nem status —
   * quem decide isso é o resto do fluxo (o Distribuidor atribui logo em seguida).
   * Devolve false se o departamento não existe ou está desativado.
   */
  async setDepartmentSystem(conversationId: string, departmentId: string | null): Promise<boolean> {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { department: { select: { name: true } } } });
    if (!conv) return false;
    const target = departmentId ? await this.prisma.department.findFirst({ where: { id: departmentId, tenantId: conv.tenantId, isActive: true }, select: { id: true, name: true } }) : null;
    if (departmentId && !target) return false;
    if ((conv.departmentId ?? null) === (target?.id ?? null)) return true;
    const updated = await this.prisma.conversation.update({ where: { id: conversationId }, data: { departmentId: target?.id ?? null } });
    await this.registrar({ tenantId: conv.tenantId, conversationId, type: 'department_changed', actorId: null, reason: departmentChangeReason(conv.department?.name, target?.name) });
    this.gateway.emitConversation(conv.tenantId, updated);
    return true;
  }

  /** Devolver para a fila (sem dono, volta a Aguardando). */
  async release(tenantId: string, id: string, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (!may(by, 'conversations.transfer_any') && conv.assigneeId !== by.id) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode devolver.');
    const updated = await this.prisma.conversation.update({ where: { id }, data: { assigneeId: null, status: 'waiting' } });
    await this.registrar({ tenantId, conversationId: id, type: 'released', actorId: by.id, fromStatus: conv.status, toStatus: 'waiting' });
    this.gateway.emitConversation(tenantId, updated);
    return updated;
  }

  /** Departamento padrão do número, se ainda ativo (docs/departamentos.md#departamento-do-número). */
  private async departamentoPadrao(tenantId: string, id: string | null) {
    if (!id) return null;
    return (await this.prisma.department.count({ where: { id, tenantId, isActive: true } })) ? id : null;
  }

  /**
   * Status de uma conversa NOVA aberta pelo painel conforme a lista de isentos: conversa livre já
   * nasce aberta e sem dono (docs/contatos-isentos.md#conversa-livre); o resto nasce em Aguardando.
   */
  /** Conversa criada já encerrada (envio pelo sistema): só as marcas do modo, sem mexer no status. */
  private async isencaoDaEncerrada(tenantId: string, phone: string, numberId: string) {
    const { modo, freeReported } = await conversationMode(this.prisma, tenantId, phone, numberId);
    return { ticketExempt: modo !== 'none', freeReported };
  }

  private async novaConversaPorModo(tenantId: string, phone: string, numberId: string) {
    const { modo, freeReported } = await conversationMode(this.prisma, tenantId, phone, numberId);
    return modo === 'free'
      ? { status: 'in_progress' as const, assigneeId: null, ticketExempt: true, freeReported }
      : { status: 'waiting' as const, ticketExempt: modo !== 'none' };
  }

  /**
   * Devolução automática de quem saiu do plantão (docs/redistribuicao-automatica.md#saiu-do-plantão).
   * Só devolve se a conversa continua aberta e com a mesma pessoa: se ela voltou e respondeu, ou
   * alguém já assumiu, não mexe. Sem mensagem ao contato.
   */
  async releaseSystem(tenantId: string, id: string, fromAssigneeId: string, reason: string, note: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true } });
    if (!conv) return false;
    const r = await this.prisma.conversation.updateMany({ where: { id, tenantId, assigneeId: fromAssigneeId, status: { not: 'closed' } }, data: { assigneeId: null, status: 'waiting' } });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    await this.registrar({ tenantId, conversationId: id, type: 'released', actorId: null, fromStatus: conv.status, toStatus: 'waiting', reason });
    this.gateway.emitConversation(tenantId, updated);
    await this.systemNote(id, note).catch((err) => this.log.warn(`nota da devolução não gravada (${id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }

  async one(tenantId: string, id: string) {
    const row = await this.prisma.conversation.findFirstOrThrow({
      where: { id, tenantId },
      include: LIST_INCLUDE,
    });
    return this.presentContact(await this.presentChannel(row));
  }

  /**
   * Conversa aberta na tela: `number`/`numberId`/`lastInboundAt` são os do número de ENVIO
   * (docs/troca-de-numero.md) — é com eles que o composer decide janela, template e o
   * `expectedNumberId`. `homeNumber` = o número em que a conversa nasceu. Nunca trocou: igual.
   */
  private async presentChannel<T extends ChannelFields & { tenantId: string; number: { id: string } }>(row: T) {
    const base = { ...row, homeNumber: row.number };
    if (!row.channelChangedAt) return base;
    const lastInboundAt = await lastInboundOn(this.prisma, row, channelIdOf(row));
    if (!row.channelNumberId) return { ...base, lastInboundAt };
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: row.channelNumberId, tenantId: row.tenantId }, select: LIST_INCLUDE.number.select });
    return number ? { ...base, number: number as T['number'], numberId: number.id, lastInboundAt } : { ...base, lastInboundAt };
  }

  /**
   * A conversa vista pelo número de envio: `numberId`, `number` (linha inteira) e `lastInboundAt`
   * (janela de 24h) passam a ser os do canal — ou os de `via`, quando o envio tem número próprio
   * (transmissão, lembrete pelo número do sistema). Conversa que nunca trocou de número e envio
   * pelo número dela voltam como vieram: regra antiga intacta (docs/troca-de-numero.md).
   */
  async comCanal<T extends ChannelFields & { tenantId: string; number: unknown }>(conv: T, via?: string | null): Promise<T> {
    const alvo = via ?? channelIdOf(conv);
    if (!conv.channelChangedAt && alvo === conv.numberId) return conv;
    const lastInboundAt = await lastInboundOn(this.prisma, conv, alvo);
    const number = alvo === conv.numberId && conv.number && typeof conv.number === 'object' && 'tenantId' in conv.number
      ? conv.number
      : await this.prisma.whatsAppNumber.findFirst({ where: { id: alvo, tenantId: conv.tenantId } });
    if (!number) throw new UnprocessableEntityException('O número de envio desta conversa não existe mais. Escolha outro em "Enviando por".');
    return { ...conv, numberId: alvo, number: number as T['number'], lastInboundAt };
  }

  /**
   * Atendente troca o número de envio (docs/troca-de-numero.md). Qualquer número conectado no
   * escopo de quem troca (API oficial ou QR Code, inclusive de um tipo para o outro), conversa aberta
   * e de quem troca (ou livre/isenta, ou quem pode assumir a dos outros). Não manda nada: as regras
   * do envio valem pelo número NOVO — oficial com a janela fechada pede template; QR Code para quem
   * nunca falou com aquele número conta como contato frio (limite por dia, `assertColdAllowed`).
   */
  async switchChannel(tenantId: string, by: Viewer, id: string, numberId: string) {
    if (!may(by, 'conversations.switch_number')) throw new ForbiddenException('Você não tem permissão para trocar o número de envio.');
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { number: true, contact: { select: { isGroup: true } } } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Abra um novo atendimento para trocar o número.');
    if (conv.contact.isGroup) throw new BadRequestException('Grupo não troca de número.');
    if (conv.assigneeId && conv.assigneeId !== by.id && !conv.ticketExempt && !may(by, 'conversations.take_over')) {
      throw new ForbiddenException('Só quem está atendendo pode trocar o número de envio.');
    }
    if (!conv.assigneeId && !conv.ticketExempt) throw new BadRequestException('Assuma o atendimento antes de trocar o número de envio.');
    const atual = await this.comCanal(conv);
    if (atual.numberId === numberId) return this.one(tenantId, id);
    const destino = await this.prisma.whatsAppNumber.findFirst({ where: { id: numberId, tenantId, deletedAt: null } });
    if (!destino || !canUseNumber(by, destino.id)) throw new NotFoundException('Número não encontrado');
    if (!destino.isActive || destino.status !== 'connected') throw new BadRequestException(`O número "${destino.label}" está desconectado.`);
    // o contato já tem atendimento ABERTO no número novo (conversa própria ou outra que envia por ele):
    // juntar dois atendimentos abertos não é troca de número — abra aquela
    const aberta = await this.prisma.conversation.findFirst({
      where: { tenantId, contactId: conv.contactId, id: { not: conv.id }, status: { not: 'closed' }, OR: [{ numberId: destino.id }, { channelNumberId: destino.id }] },
      select: { id: true },
    });
    if (aberta) throw new ConflictException({ code: 'channel_busy', conversationId: aberta.id, message: `Este contato já tem um atendimento aberto pelo número "${destino.label}". Abra aquela conversa.` });
    await this.aplicarCanal(conv.id, destino.id, by.id);
    return this.one(tenantId, id);
  }

  /**
   * Mensagem do contato numa conversa que já trocou de número: entrou pelo número de envio →
   * atualiza a janela dele; entrou por outro (o antigo, por exemplo) → a conversa passa a
   * responder por ele, que é onde a janela está aberta. Mensagem fora de ordem (mais antiga que a
   * última recebida) não muda o canal. Nunca derruba a entrada da mensagem.
   */
  async followInboundChannel(antes: ChannelFields & { channelHistory: string[] }, numberId: string, at: Date) {
    if (!antes.channelChangedAt) return;
    try {
      if (channelIdOf(antes) === numberId) {
        await this.prisma.conversation.updateMany({ where: { id: antes.id, OR: [{ channelLastInboundAt: null }, { channelLastInboundAt: { lt: at } }] }, data: { channelLastInboundAt: at } });
        return;
      }
      if (antes.lastInboundAt && at < antes.lastInboundAt) return;
      await this.aplicarCanal(antes.id, numberId, null, 'o contato escreveu por este número');
    } catch (err) {
      this.log.error(`canal da conversa ${antes.id} não acompanhou a mensagem do número ${numberId}: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Grava a troca do número de envio — sem conferir permissão nem posse (quem chama confere).
   * `alvo` = o número da conversa: volta ao normal (`channelNumberId` nulo). Leva a janela de 24h
   * do número novo, o histórico de canais e o evento `channel_changed`. Devolve false se já era ele.
   */
  private async aplicarCanal(conversationId: string, alvo: string, actorId: string | null, motivo?: string) {
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { number: { select: { label: true } }, channelNumber: { select: { label: true } } } });
    const atual = channelIdOf(conv);
    if (atual === alvo) return false;
    const destino = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: alvo, tenantId: conv.tenantId }, select: { label: true } });
    const janela = await lastInboundOn(this.prisma, conv, alvo);
    const home = alvo === conv.numberId;
    // o número era canal de outra conversa ENCERRADA do contato: a partir daqui ele é desta
    if (!home) await this.prisma.conversation.updateMany({ where: { contactId: conv.contactId, channelNumberId: alvo, id: { not: conv.id }, status: 'closed' }, data: { channelNumberId: null } });
    let r: Prisma.BatchPayload;
    try {
      r = await this.prisma.conversation.updateMany({
        // otimista: se outra troca passou no meio, esta não sobrescreve
        where: { id: conv.id, channelNumberId: conv.channelNumberId },
        data: {
          channelNumberId: home ? null : alvo,
          channelChangedAt: new Date(),
          channelLastInboundAt: janela,
          ...(!home && !conv.channelHistory.includes(alvo) && { channelHistory: { set: [...conv.channelHistory, alvo] } }),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Este número já está em uso por outra conversa deste contato.');
      throw err;
    }
    if (r.count === 0) throw new ConflictException('O número de envio desta conversa mudou agora há pouco. Abra a conversa de novo.');
    const de = (conv.channelNumber ?? conv.number).label;
    await this.registrar({ tenantId: conv.tenantId, conversationId: conv.id, type: 'channel_changed', actorId, fromStatus: conv.status, toStatus: conv.status, reason: `${de} → ${destino.label}${motivo ? ` (${motivo})` : ''}` });
    this.gateway.emitConversation(conv.tenantId, await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } }));
    return true;
  }

  /** Número de envio da conversa (linha inteira) — template no composer é conferido nele. */
  async channelNumberOf(tenantId: string, id: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { number: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    return (await this.comCanal(conv)).number;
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
    return rows.map((m) => this.present(m));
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
    return rows.map((m) => this.present(m));
  }

  /**
   * Checagem antes do 1º envio a um contato neste número (docs/envio.md#número-sem-whatsapp):
   * mandar para telefone inexistente é sinal de lista comprada. `false` marca o contato e recusa;
   * `null` (provider não sabe) deixa seguir. Quem chama passa a consulta (o provider fica no
   * módulo do WhatsApp, que depende deste).
   */
  private async assertHasWhatsApp(contactId: string, numberId: string, phone: string, check?: PhoneCheck) {
    if (!check) return;
    const anterior = await this.prisma.conversation.findFirst({ where: { contactId, numberId, lastInboundAt: { not: null } }, select: { id: true } });
    if (anterior) return; // já escreveu por este número: existe
    if ((await check(numberId, phone)) === false) {
      await this.prisma.contact.update({ where: { id: contactId }, data: { waInvalidAt: new Date() } });
      throw new BadRequestException({ code: 'contact_no_whatsapp', message: `O número ${phone} não tem WhatsApp.` });
    }
  }

  /** Última mensagem do contato NESTE número, somando as conversas dele aqui — base do envio frio. */
  private async lastInboundOnNumber(c: { contactId: string; numberId: string; lastInboundAt: Date | null }) {
    if (isWarm(c.lastInboundAt)) return c.lastInboundAt;
    const r = await this.prisma.conversation.aggregate({ where: { contactId: c.contactId, numberId: c.numberId }, _max: { lastInboundAt: true } });
    return r._max.lastInboundAt;
  }

  /**
   * Regra do envio frio (cold-send.ts): o contato não escreveu neste número nas últimas 24h.
   * QR → o atendente gasta uma das vagas de contato frio do dia (409
   * `cold_quota_exhausted` quando acabam); o automático é recusado (409 `cold_send_unofficial`).
   * Oficial → a Meta já exige template (checado antes); para o atendente entra também o recurso
   * do plano. Envio do sistema não confere o recurso: campanha e agenda têm os próprios.
   */
  private async assertColdAllowed(c: { tenantId: string; contactId: string; numberId: string; lastInboundAt: Date | null; number: { provider: string; sendLimits?: Prisma.JsonValue | null } }, author?: Viewer) {
    if (isWarm(await this.lastInboundOnNumber(c))) return;
    // grupo nas conversas: o admin liberou o grupo, não é "contato frio" (docs/grupos.md#grupos-nas-conversas)
    if ((await this.prisma.contact.findUnique({ where: { id: c.contactId }, select: { isGroup: true } }))?.isGroup) return;
    if (c.number.provider !== 'meta') {
      if (!author) {
        // automático: só segue se um atendente já gastou a vaga deste contato (falou primeiro ou disparou o fluxo)
        if (await hasColdSlot(this.redis, c.numberId, c.contactId)) return;
        throw new ConflictException({ code: 'cold_send_unofficial', message: COLD_UNOFFICIAL_MESSAGE });
      }
      const vaga = await claimColdContact(this.redis, c.numberId, c.contactId, coldPerDay(c.number.sendLimits));
      if (!vaga.ok) throw new ConflictException({ code: 'cold_quota_exhausted', message: coldQuotaMessage(vaga.resetsAt, vaga.max), resetsAt: vaga.resetsAt });
      return;
    }
    if (!author || author.role === 'super_admin') return;
    const plan = await this.usage.limits(c.tenantId);
    if (!plan?.limits.features?.includes('proactive_messaging')) {
      throw new ForbiddenException({ code: 'feature_proactive', message: `"${PLAN_FEATURE_LABEL.proactive_messaging}" não está incluído no seu plano: falar com quem não escreveu nas últimas 24h depende dele. Faça upgrade em Plano e uso.` });
    }
  }

  /**
   * Antes de um fluxo disparado À MÃO começar: o que faria ele falhar em silêncio no 1º envio vira
   * erro na hora, para o atendente. Contato frio no QR gasta uma vaga do dia (como se o atendente
   * tivesse escrito) — depois disso as mensagens do fluxo passam (`hasColdSlot`).
   */
  async assertFlowCanStart(conversationId: string) {
    const achada = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { number: { select: { provider: true, status: true, sendLimits: true } }, contact: { select: { optOutAt: true } } } });
    if (!achada) throw new NotFoundException('Conversa não encontrada');
    // o fluxo sai pelo número de envio (docs/troca-de-numero.md)
    const conv = await this.comCanal(achada);
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para iniciar um fluxo.');
    if (conv.number.status !== 'connected') throw new BadRequestException('O número está desconectado: o fluxo não teria como enviar. Conecte de novo em Números.');
    if (conv.contact.optOutAt) throw new BadRequestException('O contato pediu para não receber mensagens automáticas, então o fluxo não pode ser enviado. Responda pelo campo de mensagem.');
    if (isWarm(await this.lastInboundOnNumber(conv))) return;
    if (conv.number.provider === 'meta') throw new BadRequestException('O contato não escreve há mais de 24 horas: na API oficial, depois disso só sai template aprovado. Use "Enviar template".');
    const vaga = await claimColdContact(this.redis, conv.numberId, conv.contactId, coldPerDay(conv.number.sendLimits));
    if (!vaga.ok) throw new ConflictException({ code: 'cold_quota_exhausted', message: coldQuotaMessage(vaga.resetsAt, vaga.max), resetsAt: vaga.resetsAt });
  }

  /** Vagas de contato frio usadas no número (só QR; o oficial fala primeiro por template). */
  async coldQuota(tenantId: string, numberId: string) {
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: numberId, tenantId, deletedAt: null }, select: { provider: true, sendLimits: true } });
    if (!number) throw new NotFoundException('Número não encontrado');
    if (number.provider === 'meta') return null;
    return coldQuota(this.redis, numberId, coldPerDay(number.sendLimits));
  }

  /**
   * Envio pelo sistema (fluxos de automação): sem autor humano, não assume a conversa,
   * respeita quota e janela de 24h, passa pela mesma fila.
   */
  async sendAsSystem(conversationId: string, text?: string, media?: { key: string; type: 'image' | 'document' | 'audio' | 'video'; name?: string; voice?: boolean }, interactive?: import('@atendo/shared').InteractiveMenu, opts?: {
    idempotencyKey?: string;
    /** piso desde a entrega da anterior (atraso do Conteúdo) */
    minGapMs?: number;
    /** template aprovado (Meta): dispensa a janela de 24h, conta na quota de templates */
    template?: NonNullable<OutboundMessage['template']>;
    /** envia em conversa encerrada sem reabrir (lembrete): ela continua encerrada até o contato responder */
    allowClosed?: boolean;
    /** dispensa a regra do envio frio — só a Agenda (lembretes e aviso ao profissional), ver cold-send.ts */
    allowCold?: boolean;
    /** sai por este número, não pelo de envio da conversa (transmissão, número do sistema) — docs/troca-de-numero.md */
    numberId?: string;
  }) {
    const key = opts?.idempotencyKey;
    if (key) {
      // mesmo envio repetido (job reprocessado, lote de campanha refeito): devolve o que já existe
      const dup = await this.byIdempotencyKey(conversationId, key);
      if (dup) return dup;
    }
    const achada = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { number: true, contact: { select: { optOutAt: true, waInvalidAt: true } } } });
    if (!achada || (achada.status === 'closed' && !opts?.allowClosed)) throw new BadRequestException('Conversa indisponível');
    // número, janela e cota daqui para baixo são os do número por onde a mensagem sai
    const conv = await this.comCanal(achada, opts?.numberId);
    // descadastro vale para TODO envio automático (docs/envio.md#descadastro); o atendente segue respondendo
    if (conv.contact.optOutAt) throw new BadRequestException({ code: 'contact_opted_out', message: 'O contato pediu para não receber mensagens automáticas.' });
    if (conv.contact.waInvalidAt) throw new BadRequestException({ code: 'contact_no_whatsapp', message: 'Este telefone não tem WhatsApp.' });
    if (conv.number.status !== 'connected') throw new BadRequestException('O número está desconectado: a mensagem automática não saiu. Conecte de novo em Números (QR Code).');
    const template = opts?.template;
    if (template && conv.number.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');
    if (conv.number.provider === 'meta' && !template && !inMetaWindow(conv.lastInboundAt)) throw new BadRequestException('O contato não escreve há mais de 24 horas: na API oficial da Meta, depois disso só sai template aprovado.');
    if (!opts?.allowCold) await this.assertColdAllowed(conv);
    const quota = await this.usage.canSend(conv.tenantId, template ? 'templates' : 'messages', conv.numberId);
    if (!quota.ok) throw new ForbiddenException(quota.reason);
    // variações `{Oi|Olá}` sorteadas por envio: robô mandando o texto idêntico a todos é padrão de spam
    if (text) text = spin(text);
    // no histórico do painel a mensagem interativa aparece como texto + opções numeradas
    const shown = interactive?.options.length ? `${text ?? ''}\n\n${interactive.options.map((o, i) => `${i + 1} - ${o.title}`).join('\n')}` : text;
    const created = await this.createOnce(conversationId, key, () => this.prisma.message.create({
      data: { conversationId, numberId: conv.numberId, direction: 'out', type: template ? 'template' : media ? media.type : 'text', status: 'pending', text: shown, mediaUrl: media?.key, mediaName: media?.name, idempotencyKey: key, raw: template ? ({ template } as Prisma.InputJsonValue) : interactive ? ({ interactive, body: text } as unknown as Prisma.InputJsonValue) : media?.voice === false ? { voice: false } : undefined },
    }));
    if (!created.fresh) return created.message;
    const message = created.message;
    await this.prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date(), lastMessagePreview: clip(messagePreview({ type: template ? 'template' : media ? media.type : 'text', text: shown, mediaName: media?.name }), 120), awaitingSince: null } });
    await enqueueOutbound(this.outbound, message, { minGapMs: opts?.minGapMs });
    this.gateway.emitMessage(conv.tenantId, this.present(message));
    return message;
  }

  /** Número do tenant usado para mensagens do sistema (lembretes): o preferido nas configurações ou o primeiro conectado. */
  private async systemNumber(tenantId: string, preferredId?: string | null) {
    const n = (preferredId && (await this.prisma.whatsAppNumber.findFirst({ where: { id: preferredId, tenantId, status: 'connected', isActive: true } })))
      || (await this.prisma.whatsAppNumber.findFirst({ where: { tenantId, status: 'connected', isActive: true }, orderBy: { createdAt: 'asc' } }));
    if (!n) throw new BadRequestException('Nenhum número conectado para enviar. Conecte um número em Números.');
    return n;
  }

  /**
   * Manda uma mensagem do sistema para um contato: reaproveita a conversa aberta ou cria uma.
   *
   * `allowClosed` (lembretes): sem conversa aberta, usa a última do contato no número do sistema
   * — ou cria — e envia nela **sem reabrir**. Sem isto a conversa nascia encerrada e o
   * `sendAsSystem` recusava: lembrete para quem não estava em atendimento nunca saía.
   *
   * `outsideWindow`: número Meta e contato fora da janela de 24h → pede o template a quem chamou
   * (recebe o número, porque o template é aprovado por conta). Sem ele, o envio é recusado.
   */
  async sendToContact(tenantId: string, contactId: string, text: string, opts?: { preferredNumberId?: string | null; interactive?: import('@atendo/shared').InteractiveMenu; idempotencyKey?: string; allowClosed?: boolean; allowCold?: boolean; checkPhone?: PhoneCheck; outsideWindow?: (numberId: string) => Promise<TemplateOutbound | null> }) {
    const contact = await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    let conv = await this.prisma.conversation.findFirst({ where: { tenantId, contactId, status: { not: 'closed' } }, orderBy: { lastMessageAt: 'desc' }, include: { number: { select: { provider: true } } } });
    // sem conversa aberta: sai pelo número do sistema (não pelo canal de uma conversa encerrada)
    let via: string | undefined;
    if (!conv) {
      const number = await this.systemNumber(tenantId, opts?.preferredNumberId);
      via = number.id;
      const doNumero = opts?.allowClosed
        ? (await channelConversation(this.prisma, number, contactId, { tenantId })) ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }))
        : null;
      conv = (doNumero && (await this.prisma.conversation.findUnique({ where: { id: doNumero.id }, include: { number: { select: { provider: true } } } })))
        || (await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, status: 'closed', closedAt: new Date(), ...(await this.isencaoDaEncerrada(tenantId, contact.phone, number.id)) }, include: { number: { select: { provider: true } } } }));
    }
    // aberta: pelo número de envio dela (docs/troca-de-numero.md)
    const canal = await this.comCanal(conv, via);
    await this.assertHasWhatsApp(contact.id, canal.numberId, contact.phone, opts?.checkPhone);
    const send = { idempotencyKey: opts?.idempotencyKey, allowClosed: opts?.allowClosed, allowCold: opts?.allowCold, numberId: via };
    if (canal.number.provider === 'meta' && !inMetaWindow(canal.lastInboundAt) && opts?.outsideWindow) {
      const tpl = await opts.outsideWindow(canal.numberId);
      if (!tpl?.template) throw new BadRequestException('O contato não escreve há mais de 24 horas e não há template aprovado configurado para este envio (na API oficial, depois de 24 horas só sai template).');
      return this.sendAsSystem(conv.id, tpl.text, tpl.systemMedia, undefined, { ...send, template: tpl.template });
    }
    return this.sendAsSystem(conv.id, text, undefined, opts?.interactive, send);
  }

  /**
   * Envio de TRANSMISSÃO: sempre pelo número da campanha (na conversa do contato com ele, sem
   * reabrir — fica encerrada até o contato responder), com a mídia e o template da campanha.
   * Contato frio liberado: a campanha já passou pelo aceite de risco (QR) ou é template (Meta),
   * e o ritmo/teto ficam no despachante (docs/envio.md#transmissão). Descadastro e "sem
   * WhatsApp" continuam valendo (`sendAsSystem`).
   */
  async sendCampaign(tenantId: string, contactId: string, numberId: string, p: { text?: string; media?: { key: string; type: 'image' | 'document' | 'audio' | 'video'; name?: string }; template?: NonNullable<OutboundMessage['template']>; idempotencyKey: string }) {
    const contact = await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    // a conversa que usa o número da campanha como canal é a do contato (docs/troca-de-numero.md)
    const number = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: numberId, tenantId }, select: { id: true, provider: true } });
    const conv = (await channelConversation(this.prisma, number, contactId, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId, numberId }, orderBy: { lastMessageAt: 'desc' } }))
      ?? (await this.prisma.conversation.create({ data: { tenantId, numberId, contactId, status: 'closed', closedAt: new Date() } }));
    await this.assertHasWhatsApp(contact.id, numberId, contact.phone);
    return this.sendAsSystem(conv.id, p.text, p.media, undefined, { idempotencyKey: p.idempotencyKey, template: p.template, allowClosed: true, allowCold: true, numberId });
  }

  /** Manda para um telefone qualquer (ex.: WhatsApp do barbeiro). Cria contato/conversa se preciso. */
  async sendToPhone(tenantId: string, phone: string, text: string, opts?: { closeAfter?: boolean; contactName?: string; preferredNumberId?: string | null; idempotencyKey?: string; allowCold?: boolean; checkPhone?: PhoneCheck }) {
    const clean = phone.replace(/\D/g, '');
    const contact = await this.prisma.contact.upsert({ where: { tenantId_phone: { tenantId, phone: clean } }, create: { tenantId, phone: clean, name: opts?.contactName, ...(opts?.contactName && { nameSource: 'manual' as const }) }, update: {} });
    const number = await this.systemNumber(tenantId, opts?.preferredNumberId);
    await this.assertHasWhatsApp(contact.id, number.id, clean, opts?.checkPhone);
    let conv = (await channelConversation(this.prisma, number, contact.id, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { contactId: contact.id, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }));
    if (!conv) conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, status: 'closed', closedAt: new Date(), ...(await this.isencaoDaEncerrada(tenantId, contact.phone, number.id)) } });
    // conversa fechada: sendAsSystem exige aberta → abre, envia, fecha de novo (não polui a fila)
    if (conv.status === 'closed') await this.prisma.conversation.update({ where: { id: conv.id }, data: { status: 'in_progress' } });
    const m = await this.sendAsSystem(conv.id, text, undefined, undefined, { idempotencyKey: opts?.idempotencyKey, allowCold: opts?.allowCold, numberId: number.id });
    if (opts?.closeAfter !== false) {
      const fechada = await this.prisma.conversation.update({ where: { id: conv.id }, data: { status: 'closed', closedAt: new Date(), ...BOT_PAUSE_CLEAR } });
      // o envio acima emitiu a conversa aberta; sem este aviso ela ficava em "Em atendimento" até o F5
      this.gateway.emitConversation(fechada.tenantId, fechada);
    }
    return m;
  }

  /** `ignoreInReports`: encerramento do fluxo "fora dos relatórios" (docs/fluxos.md#ação) — vai congelado no evento */
  async setStatusSystem(conversationId: string, status: ConversationStatus, opts: { ignoreInReports?: boolean } = {}) {
    const antes = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { status: true, botPausedAt: true } });
    if (status === 'closed' && antes?.status !== 'closed' && await this.reaberturaSilenciosa(conversationId)) {
      return this.fecharDeNovo(conversationId);
    }
    // quem atendeu de fato (antes de mudar o status): o último da equipe que respondeu neste atendimento
    const atendeu = status === 'closed' ? await this.quemAtendeu(conversationId) : null;
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status,
        closedAt: status === 'closed' ? new Date() : null,
        // status mudou: o selo "respondida pelo celular" era daquele momento
        deviceReplyAt: null,
        // encerrar limpa a pausa do robô: o próximo atendimento começa normal
        ...(status === 'closed' && BOT_PAUSE_CLEAR),
        ...(status === 'waiting' && { assigneeId: null }),
        // sair de encerrado começa outro atendimento: o desfecho do anterior fica congelado no
        // histórico, e deixá-lo aqui marcaria o atendimento novo como se já tivesse resultado
        ...(status !== 'closed' && { outcome: 'none' as const, outcomeValue: null, outcomeReason: null, outcomeAt: null, outcomeById: null }),
        // encerrado pela automação: último encerramento sem resultado nem motivo
        ...(status === 'closed' && { lastClosedAt: new Date(), lastCloseOutcome: 'none' as const, lastCloseReasonId: null }),
      },
    });
    const transitorias = status === 'closed' ? await this.tagsDoAtendimento([conversationId]) : null;
    // ator nulo: foi o fluxo, não uma pessoa — e a diferença importa na auditoria (o ranking não
    // conta). `targetId` = quem da equipe atendeu: o filtro de consultor do relatório traz o
    // atendimento dele que o robô fechou (docs/07-api.md › /reports/attendances). Só robô = nulo
    await this.registrar({ tenantId: conv.tenantId, conversationId, type: tipoDaTransicao(antes?.status, status), fromStatus: antes?.status, toStatus: status, reason: 'automação', ...(atendeu && { targetId: atendeu }), ...(status === 'closed' && opts.ignoreInReports && { ignoreInReports: true }), ...(transitorias && { stageTagId: transitorias.get(conversationId)?.stage ?? null, tagSnapshot: transitorias.get(conversationId)?.ids ?? [] }) });
    if (status === 'closed') await this.limparTransitorias([conversationId]);
    if (status === 'closed' && antes?.botPausedAt) await this.registrar({ tenantId: conv.tenantId, conversationId, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    if (status === 'closed') await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(conv.tenantId, conv);
    return conv;
  }

  /**
   * "Encerrar conversa" do fluxo com resultado (Comprou/Não comprou) — docs/fluxos.md#ação.
   * Conta nos relatórios como o encerramento do atendente: o evento e a venda vão em nome do
   * **dono da conversa** (ranking, metas, conversão); sem dono, ator nulo — entra no total da
   * empresa e fica fora do ranking. `viaFlow` marca no histórico que foi o robô.
   *
   * O robô não tem a quem perguntar: motivo inválido ou faltando, ou motivo que exige tag sem
   * tag, não trava — encerra assim mesmo e devolve avisos para o fluxo mandar à equipe. Não
   * dispara fluxo de encerramento nem pesquisa (o fluxo que encerrou já é a automação).
   */
  async closeByFlow(conversationId: string, d: { outcome: 'won' | 'lost'; value?: number | null; closeReasonId?: string | null; flowName: string }): Promise<string[]> {
    const avisos: string[] = [];
    const antes = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { tenantId: true, status: true, assigneeId: true, botPausedAt: true } });
    if (!antes || antes.status === 'closed') return avisos;
    const tenantId = antes.tenantId;
    // empresa sem venda (atendimento): o valor do card não vira faturamento
    const vendas = (await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { salesEnabled: true } }))?.salesEnabled ?? true;
    if (!vendas) d = { ...d, value: null };
    // pagamento confirmado: o robô não pode dar "Não comprou" — vira "Comprou" com o valor pago
    const pagos = await this.pagosAbertos(conversationId);
    if (pagos.ids.length && d.outcome === 'lost') {
      avisos.push(`Encerrar conversa: o atendimento tinha pagamento confirmado (${pagos.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) e foi encerrado como venda, não como perda.`);
      d = { ...d, outcome: 'won', value: null, closeReasonId: null };
    }
    let motivo: { id: string; name: string; requiresTag: boolean } | null = null;
    try {
      motivo = await this.closeReasons.resolve(tenantId, d.outcome, d.closeReasonId);
    } catch {
      avisos.push(d.closeReasonId
        ? 'Encerrar conversa: o motivo escolhido não existe mais ou não vale para esse resultado. A conversa foi encerrada sem motivo.'
        : 'Encerrar conversa: a empresa exige motivo de encerramento e o card não tem um. A conversa foi encerrada sem motivo.');
    }
    const transitorias = await this.tagsDoAtendimento([conversationId]);
    if (motivo?.requiresTag && !transitorias.get(conversationId)?.ids.length) {
      avisos.push(`Encerrar conversa: o motivo “${motivo.name}” exige tag e o atendimento não tinha nenhuma. Use "Aplicar etiqueta" antes de encerrar.`);
    }
    const dono = antes.assigneeId ? (await this.prisma.user.findFirst({ where: { id: antes.assigneeId, tenantId }, select: { id: true } }))?.id ?? null : null;
    // `value` do card = adicional; o pago entra sozinho no total
    const adicional = d.outcome === 'won' && d.value ? d.value : 0;
    const total = Math.round((adicional + (d.outcome === 'won' ? pagos.total : 0)) * 100) / 100;
    const valor = total > 0 ? new Prisma.Decimal(total) : null;
    const agora = new Date();
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: 'closed',
        closedAt: agora,
        ...BOT_PAUSE_CLEAR,
        outcome: d.outcome,
        outcomeValue: valor,
        outcomeReason: motivo?.name ?? null,
        outcomeAt: agora,
        outcomeById: dono,
        lastClosedAt: agora,
        lastCloseOutcome: d.outcome,
        lastCloseReasonId: motivo?.id ?? null,
      },
    });
    const evento = await this.registrar({
      tenantId,
      conversationId,
      type: tipoDaTransicao(antes.status, 'closed'),
      actorId: dono,
      fromStatus: antes.status,
      toStatus: 'closed',
      outcome: d.outcome,
      outcomeValue: valor,
      reason: motivo?.name ?? null,
      closeReasonId: motivo?.id ?? null,
      stageTagId: transitorias.get(conversationId)?.stage ?? null,
      tagSnapshot: transitorias.get(conversationId)?.ids ?? [],
      viaFlow: clip(d.flowName, 120),
    });
    await this.limparTransitorias([conversationId]);
    if (pagos.ids.length && d.outcome === 'won') await this.prisma.budget.updateMany({ where: { id: { in: pagos.ids }, closeEventId: null }, data: { closeEventId: evento.id } });
    if (adicional > 0) {
      await this.prisma.sale.create({ data: { tenantId, conversationId, contactId: conv.contactId, userId: dono, amount: new Prisma.Decimal(adicional), notes: `Venda registrada pelo fluxo “${d.flowName}”`.slice(0, 500), closedAt: agora } });
    }
    if (antes.botPausedAt) await this.registrar({ tenantId, conversationId, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(tenantId, conv);
    return avisos;
  }

  /**
   * Envio do atendente. Sai SEMPRE pelo número da conversa, lido do banco — nada no payload escolhe
   * o número, e não há fallback para outro: se o canal não pode enviar, a mensagem não sai.
   * `expectedNumberId` é o canal que a tela mostrava; se a conversa não está mais nele, 409 sem enviar.
   */
  async send(tenantId: string, author: Viewer, conversationId: string, input: Omit<OutboundMessage, 'to'> & { mediaKey?: string; forwarded?: boolean; expectedNumberId?: string; idempotencyKey?: string; simulateTypingChars?: number; /** cartão no nosso chat (ex.: Pix com "Copiar chave Pix") */ content?: MessageContent }) {
    const authorId = author.id;
    const achada = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      include: { number: true },
    });
    if (!achada) throw new NotFoundException('Conversa não encontrada');
    // daqui para baixo `numberId`/`number`/`lastInboundAt` são os do número de ENVIO
    // (docs/troca-de-numero.md) — conversa que nunca trocou volta igual
    const conv = await this.comCanal(achada);
    // clique duplo / reenvio do front com a mesma chave: devolve a mensagem que já foi criada,
    // antes de qualquer regra (a primeira já passou por todas)
    const key = input.idempotencyKey;
    if (key) {
      const dup = await this.byIdempotencyKey(conv.id, key);
      if (dup) return this.present(dup);
    }
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para responder.');
    // número de outro tenant nunca deveria acontecer, mas se acontecer é bloqueio, não envio
    if (!conv.number || conv.number.tenantId !== tenantId || !conv.number.isActive) {
      throw new UnprocessableEntityException('Esta conversa não tem um número de WhatsApp válido para responder.');
    }
    if (input.expectedNumberId && input.expectedNumberId !== conv.numberId) {
      throw new ConflictException({ code: 'number_changed', message: `O canal desta conversa mudou para "${conv.number.label}". Confira antes de enviar de novo.` });
    }
    if (conv.number.status !== 'connected') {
      throw new UnprocessableEntityException(`O número "${conv.number.label}" está desconectado. Conecte-o em Números para responder.`);
    }

    // Regra da Meta: fora da janela de 24h só sai template aprovado
    if (conv.number.provider === 'meta' && !input.template) {
      const inWindow = conv.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < META_WINDOW_MS;
      if (!inWindow) throw new BadRequestException('Janela de 24h da Meta expirou. Envie um template aprovado.');
    }
    await this.assertColdAllowed(conv, author);

    const quota = await this.usage.canSend(tenantId, input.template ? 'templates' : 'messages', conv.numberId);
    if (!quota.ok) throw new ForbiddenException(quota.reason);

    // Responder = assumir. Atômico: se outra atendente assumiu no meio tempo, falha com o nome dela.
    // Conversa de OUTRA pessoa: sem permissão, ninguém responde ao cliente por ela — usa nota interna
    // (cadeado) ou transfere para si. Com `conversations.take_over` (padrão do Administrador),
    // responder assume: o atendimento passa para quem escreveu, com registro no histórico
    // (docs/18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa).
    // Conversa livre (grupo, docs/grupos.md) não tem dono: responder não assume. Contato isento
    // assume como qualquer atendimento, mas o dono NÃO trava: quem responde passa a ser o dono
    // (equipe/diretoria esquecida "em atendimento" com alguém não pode ficar sem resposta —
    // docs/contatos-isentos.md#dono-não-trava).
    if (conv.assigneeId !== authorId && !ehLivre(conv)) {
      // fila com distribuição automática: atendente não pega da fila respondendo
      if (!conv.assigneeId && !conv.ticketExempt) await this.assertQueueAllows(tenantId, author);
      const anterior = conv.assigneeId;
      const assume = !!anterior && !conv.ticketExempt && may(author, 'conversations.take_over');
      const livreParaMim = { OR: [{ assigneeId: null }, { assigneeId: authorId }] };
      // assumindo: só troca se ainda está com quem estava (outra pessoa pode ter assumido no meio)
      const onde = conv.ticketExempt ? {} : assume ? { OR: [...livreParaMim.OR, { assigneeId: anterior }] } : livreParaMim;
      const r = await this.prisma.conversation.updateMany({ where: { id: conv.id, ...onde }, data: { assigneeId: authorId, status: 'in_progress' } });
      if (r.count > 0 && conv.ticketExempt && anterior) {
        await this.registrar({ tenantId, conversationId: conv.id, type: 'transferred', actorId: authorId, targetId: authorId, fromStatus: conv.status, toStatus: 'in_progress', reason: 'Respondeu contato isento que estava com outra pessoa' });
      }
      if (r.count > 0 && assume) await this.registrarAssumiu(tenantId, conv.id, authorId, anterior!, conv.status, 'respondendo');
      if (r.count === 0) {
        const owner = await this.prisma.conversation.findUnique({ where: { id: conv.id }, include: { assignee: { select: { name: true } } } });
        throw new ConflictException(`${owner?.assignee?.name ?? 'Outro atendente'} está atendendo. Use uma nota interna ou transfira para você.`);
      }
    }

    const quoted = input.quotedExternalId
      ? await this.prisma.message.findFirst({ where: { numberId: conv.numberId, externalId: input.quotedExternalId, conversation: { tenantId } }, select: { id: true } })
      : null;
    // {{saudacao}}, {{contact.first_name}}… de resposta rápida / mensagem agendada / digitada.
    // Chave desconhecida fica como foi escrita; encaminhada e template saem intactos.
    if (input.text?.includes('{{') && !input.template && !input.forwarded) {
      const agent = await this.prisma.user.findUnique({ where: { id: authorId }, select: { name: true } });
      const ctx = await this.interpolation.forContact(tenantId, conv.contactId, {}, { agentName: agent?.name });
      input = { ...input, text: interpolate(input.text, ctx, undefined, { keepUnknown: true }) };
    }
    // assinatura obrigatória (Configurações → Atendimento): a tela já trava o botão ligado; aqui
    // é para nenhum caminho (app antigo, API) sair sem o nome. Template, encaminhada e Pix saem intactos
    if (input.text?.trim() && !input.template && !input.forwarded && !input.pix && (await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { requireSignature: true } }))?.requireSignature) {
      const nome = (await this.prisma.user.findUnique({ where: { id: authorId }, select: { name: true } }))?.name?.trim();
      if (nome) input = { ...input, text: signText(input.text, nome) };
    }
    // .webp sem legenda sai como figurinha, não como foto (sticker.ts)
    if (!input.template) input = { ...input, type: outboundMediaType(input.type, input.media?.mimeType, input.text) as OutboundMessage['type'] };
    // figurinha não leva texto: o WhatsApp não mostraria, e o histórico não pode mostrar o que não saiu
    if (input.type === 'sticker') input = { ...input, text: undefined, media: input.media && { ...input.media, caption: undefined } };
    const created = await this.createOnce(conv.id, key, () => this.prisma.message.create({
      data: {
        idempotencyKey: key,
        conversationId: conv.id,
        numberId: conv.numberId,
        direction: 'out',
        type: input.template ? 'template' : input.type,
        status: 'pending',
        text: input.text,
        mediaUrl: input.mediaKey ?? input.media?.url,
        mediaMime: input.media?.mimeType,
        mediaName: input.media?.fileName,
        quotedId: input.quotedExternalId,
        quotedMessageId: quoted?.id,
        // só no nosso histórico: nem a Cloud API nem a Evolution aceitam marcar o envio como
        // encaminhado, então no celular do contato chega como mensagem comum
        forwarded: input.forwarded ?? false,
        authorId,
        // `simulateTypingChars`: envio do atendente que ninguém digitou (resposta rápida, encaminhada,
        // agendada, só mídia) — o envio mostra "digitando…" por esse tamanho (docs/envio.md#humanização)
        raw: input.template || input.pix || input.simulateTypingChars !== undefined
          ? ({ ...(input.template && { template: input.template }), ...(input.pix && { pix: input.pix }), ...(input.simulateTypingChars !== undefined && { simulateTypingChars: input.simulateTypingChars }) } as Prisma.InputJsonValue)
          : undefined,
        content: input.content ? (input.content as unknown as Prisma.InputJsonValue) : undefined,
      },
      include: MESSAGE_INCLUDE,
    }));
    if (!created.fresh) return this.present(created.message);
    const message = created.message;

    const updatedConv = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        status: conv.status === 'waiting' ? 'in_progress' : conv.status,
        lastMessageAt: new Date(),
        lastMessagePreview: clip(messagePreview({ type: input.template ? 'template' : input.type, text: input.text, mediaName: input.media?.fileName }), 120),
        awaitingSince: null,
        unreadCount: 0,
      },
    });

    await enqueueOutbound(this.outbound, message);
    this.gateway.emitMessage(tenantId, this.present(message));
    this.gateway.emitConversation(tenantId, updatedConv);
    return this.present(message);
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
    const items = rows.slice(0, take).map(({ conversations, ...c }) => ({ ...this.presentContact({ contact: c }).contact, lastConversation: conversations[0] ?? null }));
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
    return { contacts: contacts.map((c) => this.presentContact({ contact: c }).contact), phonebook };
  }

  /**
   * Template + valores digitados/configurados → mensagem pronta para `send`/`sendAsSystem`.
   * Os valores aceitam `{{contact.first_name}}`, globais e `vars` (ex.: `{{servico}}` do
   * lembrete); variável que resolve vazia conta como não preenchida (400 com o nome dela).
   */
  async templateMessage(tenantId: string, contactId: string, definition: MessageTemplate, values: TemplateValuesInput, extra?: { agentName?: string | null; vars?: Record<string, string> }): Promise<TemplateOutbound> {
    // o arquivo do cabeçalho tem de ser do storage do próprio tenant (vem da tela ou da config salva)
    if (values.headerMediaKey && !values.headerMediaKey.startsWith(`media/${tenantId}/`)) throw new BadRequestException('Arquivo do cabeçalho inválido.');
    const ctx = await this.interpolation.forContact(tenantId, contactId, extra?.vars ?? {}, { agentName: extra?.agentName });
    const fill = (v?: TemplateValues) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, interpolate(String(x ?? ''), ctx, undefined, { keepUnknown: false })]));
    try {
      const built = buildTemplateSend(definition, {
        header: fill(values.header),
        body: fill(values.body),
        buttons: fill(values.buttons),
        headerMedia: values.headerMediaKey ? { key: values.headerMediaKey, name: values.headerMediaName } : undefined,
      });
      return {
        type: 'text',
        text: built.text,
        template: built.template,
        ...(built.media && { mediaKey: built.media.key, media: { url: built.media.key, fileName: built.media.name }, systemMedia: built.media }),
      };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Iniciar conversa pelo painel (disparo ativo): o atendente fala primeiro.
   *
   * Uma conversa por pessoa e número (ver `reopen.ts`): se já existe, é ela que recebe a
   * mensagem — encerrada volta como atendimento novo de quem iniciou. O envio em si é o `send`
   * normal (posse, quota, janela da Meta, ledger, fila com o ritmo do número); as checagens que
   * podem falhar rodam ANTES de criar/reabrir, para um envio recusado não deixar conversa
   * reaberta à toa.
   *
   * Meta: fora da janela de 24h (e contato novo) só sai template. `template.definition` vem do
   * controller já conferido na Meta; os valores podem ter `{{contact.first_name}}` etc.
   */
  async start(
    tenantId: string,
    author: Viewer,
    input: {
      numberId: string;
      contactId?: string;
      phone?: string;
      name?: string;
      text?: string;
      template?: TemplateValuesInput & { definition: MessageTemplate };
      idempotencyKey?: string;
    },
    checkPhone?: PhoneCheck,
  ) {
    if (!canUseNumber(author, input.numberId)) throw new ForbiddenException('Você não opera este número.');
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: input.numberId, tenantId, isActive: true } });
    if (!number) throw new NotFoundException('Número não encontrado');
    // sem texto e sem template: só abre a conversa (nada é enviado) — docs/07-api.md › start
    const soAbrir = !input.template && !input.text?.trim();
    if (!soAbrir && number.status !== 'connected') throw new UnprocessableEntityException(`O número "${number.label}" está desconectado. Conecte-o em Números para enviar.`);
    if (input.template && number.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');

    // contato: o escolhido na lista, ou pelo telefone digitado (reaproveita quem já existe)
    let contact = input.contactId ? await this.prisma.contact.findFirst({ where: { id: input.contactId, tenantId } }) : null;
    if (input.contactId && !contact) throw new NotFoundException('Contato não encontrado');
    if (!contact) {
      const phone = (input.phone ?? '').replace(/\D/g, '');
      if (phone.length < 10 || phone.length > 15) throw new BadRequestException('Telefone inválido. Use DDI + DDD + número (ex.: 5562999998888).');
      contact = (await this.prisma.contact.findFirst({ where: { tenantId, phone: { in: phoneVariants(phone) } } }))
        ?? (await this.prisma.contact.upsert({
          where: { tenantId_phone: { tenantId, phone } },
          create: { tenantId, phone, name: input.name?.trim() || null, ...(input.name?.trim() && { nameSource: 'manual' as const }) },
          update: {},
        }));
    }

    // o número escolhido já é (ou foi) canal de uma conversa do contato: é ela (docs/troca-de-numero.md)
    let conv = (await channelConversation(this.prisma, number, contact.id, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId: contact.id, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }));
    // conversa existente num departamento que esta pessoa não vê: não pode virar porta dos fundos
    if (conv && !canSeeDepartment(author, conv.departmentId)) {
      throw new ConflictException({ code: 'other_department', message: 'Este contato já é atendido por um departamento que você não acessa neste número.' });
    }
    // isento: o dono não trava (o `send` passa a conversa para quem escreveu)
    // com `conversations.take_over` passa: o `send` assume a conversa
    if (conv && conv.status !== 'closed' && conv.assigneeId && conv.assigneeId !== author.id && !conv.ticketExempt && !may(author, 'conversations.take_over')) {
      const owner = await this.prisma.user.findUnique({ where: { id: conv.assigneeId }, select: { name: true } });
      throw new ConflictException({ code: 'already_assigned', conversationId: conv.id, message: `${owner?.name ?? 'Outro atendente'} já está atendendo este contato neste número.` });
    }
    if (soAbrir) {
      // conversa nova nasce com quem abriu (assumida), fora da fila: vazia na fila, outro pegaria.
      // Existente fica como está — encerrada continua encerrada até alguém reabrir ou escrever.
      if (!conv) {
        conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, lastMessageAt: new Date(), departmentId: await this.departamentoPadrao(tenantId, number.defaultDepartmentId), ...(await this.novaConversaPorModo(tenantId, contact.phone, number.id)) } });
        await this.claim(tenantId, conv.id, author);
        return { conversationId: conv.id, status: 'in_progress' as const, message: null };
      }
      return { conversationId: conv.id, status: conv.status, message: null };
    }
    // janela do número ESCOLHIDO (a conversa pode estar enviando por outro)
    const janela = conv ? await lastInboundOn(this.prisma, conv, number.id) : null;
    if (number.provider === 'meta' && !input.template) {
      if (!inMetaWindow(janela)) throw new BadRequestException('Na API oficial só dá para falar primeiro com template aprovado (o contato não escreveu nas últimas 24h).');
    }
    // telefone sem WhatsApp: diz isso (e não "contato frio"), antes de criar/reabrir
    await this.assertHasWhatsApp(contact.id, number.id, contact.phone, checkPhone);
    // envio frio antes de criar/reabrir: recusado não pode deixar conversa reaberta à toa
    await this.assertColdAllowed({ tenantId, contactId: contact.id, numberId: number.id, lastInboundAt: janela, number }, author);
    const quota = await this.usage.canSend(tenantId, input.template ? 'templates' : 'messages', number.id);
    if (!quota.ok) throw new ForbiddenException(quota.reason);

    // template: variáveis do painel ({{contact.first_name}}…) resolvidas antes de ir para a Meta
    const agentName = input.template ? (await this.prisma.user.findUnique({ where: { id: author.id }, select: { name: true } }))?.name : undefined;
    const message: TemplateOutbound = input.template
      ? await this.templateMessage(tenantId, contact.id, input.template.definition, input.template, { agentName })
      : { type: 'text', text: input.text };

    if (!conv) {
      // nasce na fila sem dono: o `send` faz "responder = assumir" e põe em atendimento
      conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, lastMessageAt: new Date(), departmentId: await this.departamentoPadrao(tenantId, number.defaultDepartmentId), ...(await this.novaConversaPorModo(tenantId, contact.phone, number.id)) } });
    } else if (conv.status === 'closed') {
      conv = await this.setStatus(tenantId, conv.id, 'in_progress', author.id);
    }
    // conversa achada pelo canal, enviando por outro número agora: passa a enviar pelo escolhido
    if (channelIdOf(conv) !== number.id) await this.aplicarCanal(conv.id, number.id, author.id);
    const { systemMedia: _m, ...msg } = message;
    const sent = await this.send(tenantId, author, conv.id, { ...msg, idempotencyKey: input.idempotencyKey });
    return { conversationId: conv.id, status: 'in_progress' as const, message: sent };
  }

  /**
   * Encaminha uma mensagem para outras conversas. Cada envio é um `send` normal — mesma
   * quota, janela da Meta, posse da conversa ("responder = assumir") e ledger —, só marcado
   * como encaminhado. Falha numa conversa não impede as outras: devolve o que saiu e o que não.
   *
   * O que o provider não sabe mandar do jeito original vira texto: localização sai como link do
   * Maps, contato como nome + telefone, botões/lista como o texto da mensagem.
   */
  async forward(tenantId: string, author: Viewer, conversationId: string, messageId: string, targetIds: string[]) {
    const src = await this.prisma.message.findFirst({ where: { id: messageId, conversationId, internal: false, deletedAt: null, conversation: { tenantId } } });
    if (!src) throw new NotFoundException('Mensagem não encontrada');
    const input = this.forwardInput(tenantId, src);

    // o ConversationScopeGuard só olha `:id` (a origem); os destinos vêm no corpo e o recorte
    // por número fica aqui — conversa fora do escopo responde igual a inexistente
    const escopo = numberFilter(author);
    const deptEscopo = departmentWhere(author);
    const pedidos = [...new Set(targetIds)].filter((id) => id !== conversationId).slice(0, FORWARD_MAX_TARGETS);
    const visiveis = await this.prisma.conversation.findMany({ where: { id: { in: pedidos }, tenantId, ...(escopo && { numberId: escopo }), ...deptEscopo }, select: { id: true } });
    const ok = new Set(visiveis.map((v) => v.id));

    const sent: ReturnType<ConversationsService['present']>[] = [];
    const failed: { conversationId: string; error: string }[] = [];
    for (const id of pedidos) {
      if (!ok.has(id)) { failed.push({ conversationId: id, error: 'Conversa não encontrada' }); continue; }
      try {
        // encaminhar não é digitar: "digitando…" simulado pelo tamanho do texto
        sent.push(await this.send(tenantId, author, id, { ...input, simulateTypingChars: (input.text ?? '').length }));
      } catch (err) {
        failed.push({ conversationId: id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { sent, failed };
  }

  /**
   * Figurinhas recentes da empresa para o seletor do campo de mensagem (docs/envio.md#figurinhas):
   * recebidas e enviadas nas conversas que a pessoa enxerga, mais recentes primeiro, sem repetir.
   * Enviar uma delas reaproveita o arquivo do storage (`POST :id/messages` com `type: sticker`).
   */
  async recentStickers(tenantId: string, viewer: Viewer, limit = STICKERS_RECENT_MAX) {
    const escopo = numberFilter(viewer);
    const rows = await this.prisma.message.findMany({
      where: { type: 'sticker', deletedAt: null, internal: false, mediaUrl: { startsWith: `media/${tenantId}/` }, conversation: { tenantId, ...(escopo && { numberId: escopo }), ...departmentWhere(viewer) } },
      orderBy: { createdAt: 'desc' },
      take: 400,
      select: { id: true, mediaUrl: true, raw: true },
    });
    return dedupeStickers(rows as { id: string; mediaUrl: string; raw: unknown }[], Math.min(limit, STICKERS_RECENT_MAX))
      .map((r) => ({ id: r.id, key: r.mediaUrl, url: this.storage.signedUrl(r.mediaUrl) }));
  }

  private forwardInput(tenantId: string, m: Message): Parameters<ConversationsService['send']>[3] {
    if (m.type === 'sticker') {
      if (!m.mediaUrl || !m.mediaUrl.startsWith(`media/${tenantId}/`)) throw new BadRequestException('A figurinha ainda não está disponível para encaminhar.');
      // figurinha não leva texto
      return { type: 'sticker', mediaKey: m.mediaUrl, media: { url: m.mediaUrl, mimeType: m.mediaMime ?? 'image/webp', fileName: m.mediaName ?? undefined }, forwarded: true };
    }
    const media = ['image', 'video', 'audio', 'document'] as const;
    if ((media as readonly string[]).includes(m.type)) {
      // a mídia é reaproveitada do nosso storage; ainda baixando (ou falhou) não há o que mandar
      if (!m.mediaUrl || !m.mediaUrl.startsWith(`media/${tenantId}/`)) throw new BadRequestException('A mídia desta mensagem ainda não está disponível para encaminhar.');
      return {
        type: m.type as (typeof media)[number],
        text: m.text ?? undefined,
        mediaKey: m.mediaUrl,
        media: { url: m.mediaUrl, mimeType: m.mediaMime ?? undefined, fileName: m.mediaName ?? undefined },
        forwarded: true,
      };
    }
    const text = textoParaEncaminhar(m.text, m.content as unknown as MessageContent | null);
    if (!text) throw new BadRequestException('Esta mensagem não tem conteúdo para encaminhar.');
    return { type: 'text', text, forwarded: true };
  }

  /**
   * "Tentar novamente" numa mensagem com falha: volta para `pending` no FIM da fila da conversa
   * (`queueSeq` novo) e o prazo de expiração recomeça. A troca de status é condicional —
   * clique duplo não enfileira duas vezes. Sai pelo número da conversa; se a conversa mudou de
   * canal desde a falha, 409 em vez de mandar pelo número antigo.
   */
  async resend(tenantId: string, messageId: string) {
    const m = await this.prisma.message.findFirst({ where: { id: messageId, direction: 'out', status: 'failed', internal: false, deletedAt: null, conversation: { tenantId } }, include: { conversation: { include: { number: true } } } });
    if (!m) throw new NotFoundException('Mensagem não encontrada ou não está com falha');
    // compara com o número de ENVIO de agora (docs/troca-de-numero.md)
    const canal = await this.comCanal(m.conversation);
    if (m.numberId && m.numberId !== canal.numberId) {
      throw new ConflictException({ code: 'number_changed', message: `O canal desta conversa mudou para "${canal.number.label}". Envie a mensagem de novo.` });
    }
    if (canal.number.status !== 'connected') throw new BadRequestException(`O número "${canal.number.label}" está desconectado.`);
    // `externalId: null`: a falha pode ter vindo DEPOIS de o provider aceitar (status ERROR do
    // WhatsApp no webhook). Com o id antigo o worker achava que já tinha saído, só marcava
    // "enviada" e nada chegava ao contato — o reenvio tem de mandar de verdade.
    const r = await this.prisma.message.updateMany({ where: { id: m.id, status: 'failed' }, data: { status: 'pending', error: null, externalId: null } });
    if (r.count === 0) throw new ConflictException('Esta mensagem já foi reenviada.');
    const queueSeq = await requeueSeq(this.prisma, m.id);
    for (const seq of new Set([m.queueSeq, queueSeq ?? m.queueSeq])) await removeOutboundJob(this.outbound, { id: m.id, queueSeq: seq });
    await enqueueOutbound(this.outbound, { id: m.id, queueSeq: queueSeq ?? m.queueSeq });
    // ela passou para a frente: se a próxima da conversa já estava esperando a vez, quem sai agora é esta
    await promoteNext(this.prisma, this.outbound, m.conversationId);
    const updated = await this.prisma.message.findUniqueOrThrow({ where: { id: m.id }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.present(updated));
    return this.present(updated);
  }

  private byIdempotencyKey(conversationId: string, key: string) {
    return this.prisma.message.findUnique({ where: { conversationId_idempotencyKey: { conversationId, idempotencyKey: key } }, include: MESSAGE_INCLUDE });
  }

  /**
   * Cria a mensagem; se outra requisição com a mesma chave criou no mesmo instante (unique de
   * `conversationId + idempotencyKey`), devolve a dela em vez de duplicar.
   */
  private async createOnce<M>(conversationId: string, key: string | undefined, create: () => Promise<M>): Promise<{ fresh: true; message: M } | { fresh: false; message: Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }> }> {
    try {
      return { fresh: true, message: await create() };
    } catch (err) {
      if (!key || !(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
      const dup = await this.byIdempotencyKey(conversationId, key);
      if (!dup) throw err;
      return { fresh: false, message: dup };
    }
  }

  /**
   * Confere se o atendente pode reagir a esta mensagem e devolve o que o provider precisa.
   * Mesmas regras de responder (conversa aberta, número conectado, janela da Meta, conversa
   * de outra pessoa não), mas sem assumir a conversa: reagir não é atender.
   */
  async reactionTarget(tenantId: string, author: Viewer, conversationId: string, messageId: string) {
    const m = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, internal: false, deletedAt: null, conversation: { tenantId } },
      include: { conversation: { include: { number: true, contact: { select: { phone: true } } } } },
    });
    if (!m) throw new NotFoundException('Mensagem não encontrada');
    if (!m.externalId || m.status === 'pending' || m.status === 'failed') throw new BadRequestException('Essa mensagem não chegou ao WhatsApp — não dá para reagir a ela.');
    // reação vai pelo número por onde a mensagem passou (docs/troca-de-numero.md), com a janela dele
    const conv = await this.comCanal(m.conversation, m.numberId ?? m.conversation.numberId);
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para reagir.');
    if (conv.number.status !== 'connected') throw new BadRequestException(`O número "${conv.number.label}" está desconectado.`);
    // reagir não assume; quem pode assumir (`conversations.take_over`) também pode reagir
    if (conv.assigneeId && conv.assigneeId !== author.id && !may(author, 'conversations.take_over')) throw new ConflictException('Outro atendente está atendendo esta conversa.');
    // reação é mensagem livre para a Meta: fora da janela de 24h ela recusa
    if (conv.number.provider === 'meta') {
      const inWindow = conv.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < META_WINDOW_MS;
      if (!inWindow) throw new BadRequestException('Janela de 24h da Meta expirou — não dá para reagir.');
    }
    return { messageId: m.id, numberId: conv.numberId, to: conv.contact.phone, targetExternalId: m.externalId, targetFromMe: m.direction === 'out' };
  }

  /**
   * Grava a reação de um lado na mensagem e avisa o painel. No 1:1 cada lado tem no máximo uma:
   * a nova substitui a anterior do mesmo lado, e emoji vazio retira. Reação não é mensagem —
   * não passa pelo `UsageService`, não é cobrada.
   */
  async setReaction(tenantId: string, messageId: string, r: { fromMe: boolean; emoji: string; at: Date }) {
    const m = await this.prisma.message.findFirst({ where: { id: messageId, conversation: { tenantId } }, select: { reactions: true } });
    if (!m) return null;
    const atuais = (Array.isArray(m.reactions) ? m.reactions : []) as unknown as MessageReaction[];
    const reactions = [
      ...atuais.filter((x) => x.fromMe !== r.fromMe),
      ...(r.emoji ? [{ emoji: r.emoji, fromMe: r.fromMe, at: r.at.toISOString() }] : []),
    ];
    const updated = await this.prisma.message.update({
      where: { id: messageId },
      data: { reactions: reactions.length ? (reactions as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
      include: MESSAGE_INCLUDE,
    });
    const presented = this.present(updated);
    this.gateway.emitMessage(tenantId, presented);
    return presented;
  }

  // ---------- apagar (docs/apagar-mensagens.md) ----------

  /**
   * Quem pode apagar e como. Quem enviou apaga a PRÓPRIA mensagem (ou nota) dentro da janela;
   * o resto — do colega, do robô, recebida, antiga — exige `conversations.delete_message`.
   * Nunca lança por causa do provider: o que não dá para apagar no WhatsApp vira `notice`.
   */
  async deletionPlan(tenantId: string, actor: Viewer, conversationId: string, messageId: string): Promise<DeletionPlan> {
    const m = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, conversation: { tenantId } },
      select: {
        id: true, direction: true, internal: true, authorId: true, status: true, externalId: true, createdAt: true, deletedAt: true,
        number: { select: { id: true, status: true } },
        conversation: { select: { number: { select: { id: true, status: true } }, contact: { select: { phone: true } } } },
      },
    });
    if (!m) throw new NotFoundException('Mensagem não encontrada');
    if (m.deletedAt) throw new ConflictException('Essa mensagem já foi apagada.');
    const age = Date.now() - m.createdAt.getTime();
    if (!may(actor, 'conversations.delete_message')) {
      if (m.direction !== 'out' || m.authorId !== actor.id) throw new ForbiddenException('Seu perfil de acesso só permite apagar as suas próprias mensagens.');
      if (age > OWN_MESSAGE_DELETE_WINDOW_MS) throw new ForbiddenException('Passou o prazo para apagar esta mensagem. Peça a um gerente.');
    }
    const plan: DeletionPlan = { messageId: m.id, conversationId, cancelPending: false, revoke: null, notice: null };
    if (m.internal) return plan;
    if (m.direction === 'in') return { ...plan, notice: DELETE_NOTICE.inbound };
    if (m.status === 'pending') return { ...plan, cancelPending: true };
    // falhou / nunca chegou ao WhatsApp: não há o que apagar no celular do contato
    if (!m.externalId || m.status === 'failed') return plan;
    if (age > MESSAGE_REVOKE_WINDOW_MS) return { ...plan, notice: DELETE_NOTICE.expired };
    // sai pelo número que enviou, não pelo atual da conversa
    const number = m.number ?? m.conversation.number;
    if (number.status !== 'connected') return { ...plan, notice: DELETE_NOTICE.offline };
    return { ...plan, revoke: { numberId: number.id, to: m.conversation.contact.phone, externalId: m.externalId } };
  }

  /**
   * Grava a exclusão, o evento de auditoria e avisa o painel. A linha nunca sai do banco: é o
   * ledger de uso (`MessageUsage`) e o registro do que foi dito.
   */
  async markDeleted(tenantId: string, actor: Viewer & { name: string }, plan: DeletionPlan, outcome: { forEveryone: boolean; notice: string | null }) {
    let notice = outcome.notice;
    const mark = { deletedAt: new Date(), deletedById: actor.id, deletedByName: actor.name, deletedForEveryone: outcome.forEveryone };
    const cancelled = await this.prisma.$transaction(async (tx) => {
      let cancelled = false;
      if (plan.cancelPending) {
        // só cancela o que ainda está na fila: se o worker já entregou, ela chegou ao contato
        const c = await tx.message.updateMany({ where: { id: plan.messageId, status: 'pending', deletedAt: null }, data: { ...mark, status: 'failed', error: CANCELED_SEND } });
        cancelled = c.count > 0;
        if (!cancelled) notice = DELETE_NOTICE.alreadySent;
      }
      if (!cancelled) {
        const r = await tx.message.updateMany({ where: { id: plan.messageId, deletedAt: null }, data: mark });
        if (!r.count) throw new ConflictException('Essa mensagem já foi apagada.');
      }
      const m = await tx.message.findUniqueOrThrow({ where: { id: plan.messageId }, select: { internal: true, direction: true, authorId: true, externalId: true, deletedForEveryone: true } });
      await this.registrar({ tenantId, conversationId: plan.conversationId, type: 'message_deleted', actorId: actor.id, reason: motivoDaExclusao(m, cancelled) }, tx);
      return cancelled;
    });
    // a da frente da fila saiu: chama a próxima da conversa
    if (cancelled) await promoteNext(this.prisma, this.outbound, plan.conversationId).catch(() => undefined);
    const message = await this.prisma.message.findUniqueOrThrow({ where: { id: plan.messageId }, include: MESSAGE_INCLUDE });
    const presented = this.present(message);
    this.gateway.emitMessage(tenantId, presented);
    await this.refreshAfterDeletion(tenantId, plan.conversationId);
    return { message: presented, forEveryone: outcome.forEveryone, notice };
  }

  /**
   * O que fazer para editar uma mensagem (docs/editar-mensagens.md). Mesma divisão do apagar: o
   * service decide, o controller fala com o provider, `markEdited` grava.
   *
   * Qualquer mensagem de texto que SAIU pelo número — do próprio atendente, de colega, digitada
   * no celular ou da automação —, para quem tem `conversations.edit_message`. Uma permissão só,
   * de propósito: quem pode editar edita de qualquer origem. Ainda na fila
   * (`pending`) edita só aqui — o worker manda o texto novo. Já enviada: precisa do provider
   * (Evolution; a Meta não edita) e do prazo do WhatsApp (15 min).
   */
  async editPlan(tenantId: string, actor: Viewer, conversationId: string, messageId: string, text: string) {
    if (!may(actor, 'conversations.edit_message')) throw new ForbiddenException('Seu perfil de acesso não permite editar mensagens.');
    const novo = text.trim();
    if (!novo) throw new BadRequestException('A mensagem não pode ficar vazia. Para tirar, apague.');
    const m = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, conversation: { tenantId } },
      select: {
        id: true, direction: true, internal: true, authorId: true, status: true, externalId: true, createdAt: true, deletedAt: true, type: true, text: true, raw: true, content: true,
        author: { select: { name: true } },
        number: { select: { id: true, status: true, provider: true } },
        conversation: { select: { number: { select: { id: true, status: true, provider: true } }, contact: { select: { phone: true } } } },
      },
    });
    if (!m) throw new NotFoundException('Mensagem não encontrada');
    if (m.deletedAt) throw new ConflictException('Essa mensagem foi apagada.');
    if (m.internal) throw new BadRequestException('Nota interna não se edita: apague e escreva de novo.');
    if (m.direction !== 'out') throw new ForbiddenException('Só dá para editar mensagens enviadas pelo número, não as recebidas.');
    const raw = (m.raw ?? {}) as { template?: unknown; interactive?: unknown; key?: { fromMe?: boolean } };
    if (m.type !== 'text' || raw.template || raw.interactive || m.content) throw new BadRequestException('Só mensagens de texto podem ser editadas.');
    if (m.text === novo) throw new BadRequestException('O texto não mudou.');
    // de quem era a mensagem — vai para a auditoria junto com o texto anterior
    const origem = m.authorId ? (m.authorId === actor.id ? 'própria' : `de ${m.author?.name ?? 'outro atendente'}`) : raw.key?.fromMe ? 'enviada pelo celular' : 'da automação';
    const base = { messageId: m.id, conversationId, before: m.text ?? '', origem };
    if (m.status === 'pending') return { ...base, provider: null };
    if (m.status === 'failed' || !m.externalId) throw new ConflictException('Essa mensagem não foi entregue. Apague e envie de novo.');
    if (Date.now() - m.createdAt.getTime() > MESSAGE_EDIT_WINDOW_MS) throw new ConflictException('Passou o prazo do WhatsApp para editar (15 minutos depois do envio).');
    // sai pelo número que enviou, não pelo atual da conversa
    const number = m.number ?? m.conversation.number;
    if (number.provider === 'meta') throw new UnprocessableEntityException('A API oficial da Meta não permite editar mensagens enviadas.');
    if (number.status !== 'connected') throw new UnprocessableEntityException('O número está desconectado: não dá para editar no WhatsApp do contato agora.');
    return { ...base, provider: { numberId: number.id, to: m.conversation.contact.phone, externalId: m.externalId } };
  }

  /**
   * Grava o texto novo, o evento de auditoria (com o texto anterior) e avisa o painel.
   * Ainda na fila: só troca se continuar `pending` — se o worker entregou no meio tempo, o
   * contato recebeu o texto antigo e a tela precisa tentar de novo (agora pelo provider).
   */
  async markEdited(tenantId: string, actor: Viewer, plan: { messageId: string; conversationId: string; before: string; origem: string; provider: unknown }, text: string) {
    const novo = text.trim();
    const r = await this.prisma.message.updateMany({ where: { id: plan.messageId, deletedAt: null, ...(!plan.provider && { status: 'pending' }) }, data: { text: novo, editedAt: new Date() } });
    if (!r.count) throw new ConflictException('A mensagem acabou de ser enviada. Tente editar de novo.');
    await this.registrar({ tenantId, conversationId: plan.conversationId, type: 'message_edited', actorId: actor.id, reason: `Mensagem ${plan.origem}. Antes: "${plan.before.slice(0, 300)}${plan.before.length > 300 ? '…' : ''}"` });
    const message = await this.prisma.message.findUniqueOrThrow({ where: { id: plan.messageId }, include: MESSAGE_INCLUDE });
    // era a última da conversa: a prévia da lista mostra o texto novo
    const ultima = await this.prisma.message.findFirst({ where: { conversationId: plan.conversationId, internal: false, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { queueSeq: 'desc' }], select: { id: true } });
    if (ultima?.id === message.id) {
      const conv = await this.prisma.conversation.update({ where: { id: plan.conversationId }, data: { lastMessagePreview: clip(messagePreview({ type: message.type, text: novo }), 120) } });
      this.gateway.emitConversation(tenantId, conv);
    }
    const presented = this.present(message);
    this.gateway.emitMessage(tenantId, presented);
    return presented;
  }

  /** Conteúdo original de uma apagada. A rota exige `conversations.view_deleted`. */
  /** Link assinado novo do arquivo (ver rota `GET :id/messages/:messageId/media`). Apagada não tem. */
  async mediaLink(tenantId: string, conversationId: string, messageId: string, download: boolean): Promise<{ url: string }> {
    const m = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, deletedAt: null, conversation: { tenantId } },
      select: { mediaUrl: true, mediaName: true, mediaMime: true, type: true },
    });
    if (!m?.mediaUrl) throw new NotFoundException('Arquivo não disponível');
    if (m.mediaUrl.startsWith('http')) return { url: m.mediaUrl };
    if (!m.mediaUrl.startsWith(`media/${tenantId}/`)) throw new NotFoundException('Arquivo não disponível');
    return { url: this.storage.signedUrl(m.mediaUrl, 3600, download ? (m.mediaName || nomePadrao(m.type, m.mediaUrl)) : undefined) };
  }

  async deletedOriginal(tenantId: string, conversationId: string, messageId: string): Promise<DeletedMessageOriginal> {
    const m = await this.prisma.message.findFirst({ where: { id: messageId, conversationId, deletedAt: { not: null }, conversation: { tenantId } } });
    if (!m?.deletedAt) throw new NotFoundException('Mensagem apagada não encontrada');
    return {
      id: m.id,
      type: m.type,
      text: m.text,
      mediaUrl: m.mediaUrl && !m.mediaUrl.startsWith('http') ? this.storage.signedUrl(m.mediaUrl) : m.mediaUrl,
      mediaMime: m.mediaMime,
      mediaName: m.mediaName,
      content: m.content as unknown as MessageContent | null,
      deletedAt: m.deletedAt.toISOString(),
      deletedByName: m.deletedByName,
      deletedForEveryone: m.deletedForEveryone,
    };
  }

  /**
   * Limpar o histórico: apaga todas as mensagens da conversa **só no painel** (pedir ao provider
   * uma a uma seria uma rajada de chamadas no número — risco de bloqueio). O que estava na fila
   * é cancelado. A conversa continua existindo: é a linha do tempo com a pessoa, e se ela
   * escrever de novo a conversa segue de onde está.
   */
  async clearHistory(tenantId: string, actor: Viewer & { name: string }, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { id: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    const mark = { deletedAt: new Date(), deletedById: actor.id, deletedByName: actor.name, deletedForEveryone: false };
    const r = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.message.updateMany({ where: { conversationId, deletedAt: null, status: 'pending', direction: 'out', internal: false }, data: { ...mark, status: 'failed', error: CANCELED_SEND } });
      const rest = await tx.message.updateMany({ where: { conversationId, deletedAt: null }, data: mark });
      const total = cancelled.count + rest.count;
      if (!total) throw new BadRequestException('Não há mensagens para apagar nesta conversa.');
      const reason = `${total} ${total === 1 ? 'mensagem apagada' : 'mensagens apagadas'} só no painel${cancelled.count ? ` · ${cancelled.count} ${cancelled.count === 1 ? 'envio cancelado' : 'envios cancelados'}` : ''}`;
      await this.registrar({ tenantId, conversationId, type: 'history_cleared', actorId: actor.id, reason }, tx);
      return { cleared: total, cancelled: cancelled.count };
    });
    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessagePreview: '🚫 Histórico apagado', summaryCache: null, summaryLastMessageId: null, summaryUpdatedAt: null },
    });
    this.gateway.emitConversation(tenantId, updated);
    this.gateway.emitMessagesCleared(tenantId, conversationId);
    return r;
  }

  /**
   * Excluir a conversa (a "janela" com o contato) de vez: mensagens, eventos, tags, agendadas e
   * execuções de fluxo vão junto (cascade); o contato fica. Se a pessoa escrever de novo, nasce
   * uma conversa nova. Nada é apagado no WhatsApp (ver `clearHistory`).
   *
   * Venda e orçamento pago ficariam fora do faturamento sem ninguém perceber: com eles, recusa —
   * o caminho é limpar o histórico, que mantém o atendimento nos relatórios. Fica na auditoria.
   */
  async deleteConversation(tenantId: string, actor: Viewer & { name: string }, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { id: true, _count: { select: { sales: true, messages: true } } } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    const pagos = await this.prisma.budget.count({ where: { conversationId, status: 'PAID' } });
    if (conv._count.sales || pagos) {
      throw new BadRequestException({ code: 'has_sales', message: 'Esta conversa tem venda ou orçamento pago registrado: excluir tiraria o valor do faturamento. Use "Limpar histórico" — o atendimento continua nos relatórios.' });
    }
    await this.audit.record(tenantId, 'conversation.deleted', actor.id, [{ conversationId, data: { messages: conv._count.messages } }]);
    await this.prisma.conversation.delete({ where: { id: conversationId } });
    this.gateway.emitConversationDeleted(tenantId, conversationId);
    return { ok: true };
  }

  /** Prévia do card e resumo da IA não podem continuar mostrando o que foi apagado. */
  private async refreshAfterDeletion(tenantId: string, conversationId: string) {
    const last = await this.prisma.message.findFirst({ where: { conversationId, internal: false }, orderBy: { createdAt: 'desc' }, select: { deletedAt: true } });
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { summaryCache: null, summaryLastMessageId: null, summaryUpdatedAt: null, ...(last?.deletedAt && { lastMessagePreview: DELETED_MESSAGE_LABEL }) },
    });
    this.gateway.emitConversation(tenantId, conv);
  }

  /**
   * Nota interna ("cadeado"): admin/gerente orienta o atendente dentro da conversa.
   * Fica no histórico com destaque, só a equipe vê, nunca vai ao WhatsApp, não conta no uso.
   */
  async note(tenantId: string, author: Viewer & { name: string }, conversationId: string, text: string, media?: { key: string; mime: string; name?: string }) {
    if (!may(author, 'conversations.internal_note')) throw new ForbiddenException('Seu perfil de acesso não permite escrever notas internas.');
    const body = text.trim();
    if (!body && !media) throw new BadRequestException('A nota está vazia.');
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    // imagem (print do atendimento, docs/notas-internas.md#imagem): fica no storage do tenant, como
    // a mídia do chat — `present()` assina o link. Nunca vai ao WhatsApp nem conta no uso
    const message = await this.prisma.message.create({
      data: {
        conversationId: conv.id, direction: 'out', type: media ? 'image' : 'text', status: 'delivered', text: body || null,
        ...(media && { mediaUrl: media.key, mediaMime: media.mime, mediaName: media.name?.slice(0, 200) ?? null }),
        authorId: author.id, authorName: author.name, internal: true,
      },
      include: MESSAGE_INCLUDE,
    });
    this.gateway.emitMessage(tenantId, this.present(message));
    void this.alertNote(tenantId, author, conv, body || '📷 Imagem', message.id).catch((e) => this.log.warn(`Aviso de nota interna falhou: ${e}`));
    return this.present(message);
  }

  /**
   * Nota interna chama a atenção de quem precisa ler (docs/notas-internas.md#avisos): antes ela só
   * entrava no histórico e ninguém via. Recebem o aviso (som + cartão fixo, evento `note_alert`):
   * - quem está com o atendimento (sem dono: quem atendeu por último);
   * - quem já escreveu nota nesta conversa nos últimos 30 dias (a resposta chega a quem perguntou);
   * - quem foi citado com @Nome (primeiro nome ou nome completo, sem acento/maiúscula);
   * - com `@todos`/`@equipe`, todo mundo ativo que atende pelo número da conversa.
   * Quem escreveu nunca recebe. Citado que não atende por aquele número também não (não abriria).
   */
  private async alertNote(tenantId: string, author: { id: string; name: string }, conv: Conversation, text: string, messageId: string) {
    const lido = foldSearch(text);
    const citacoes = new Set([...lido.matchAll(/@([\p{L}\p{N}_.-]+(?:\s+[\p{L}\p{N}_.-]+)?)/gu)].map((m) => m[1]));
    const todos = /@(todos|equipe|time)\b/.test(lido);
    // Responsável pela conversa: quem está com ela; sem dono (aguardando, encerrada), quem atendeu por
    // último (assumiu, recebeu a transferência ou encerrou). E quem já escreveu nota aqui: nota é troca
    // entre a equipe, a resposta tem de chegar a quem perguntou
    const [ultimo, autores] = await Promise.all([
      conv.assigneeId ? null : this.prisma.conversationEvent.findFirst({
        where: { conversationId: conv.id, type: { in: ['claimed', 'transferred', 'closed'] } },
        orderBy: { createdAt: 'desc' }, select: { type: true, actorId: true, targetId: true },
      }),
      this.prisma.message.findMany({
        where: { conversationId: conv.id, internal: true, authorId: { not: null }, id: { not: messageId }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
        distinct: ['authorId'], select: { authorId: true }, take: 20,
      }),
    ]);
    const responsavel = conv.assigneeId ?? (ultimo?.type === 'transferred' ? ultimo.targetId : ultimo?.actorId) ?? null;
    const daConversa = new Set([responsavel, ...autores.map((a) => a.authorId)].filter((x): x is string => !!x && x !== author.id));
    if (!citacoes.size && !todos && !daConversa.size) return;
    const users = await this.prisma.user.findMany({ where: { tenantId, isActive: true, id: { not: author.id } }, select: { id: true, name: true, role: true } });
    const citado = (nome: string) => {
      const n = foldSearch(nome).trim();
      const primeiro = n.split(/\s+/)[0];
      return [...citacoes].some((c) => c === n || c.split(/\s+/)[0] === primeiro || n.startsWith(c));
    };
    const alvos = users.filter((u) => todos || daConversa.has(u.id) || citado(u.name));
    if (!alvos.length) return;
    const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
    const event = { conversationId: conv.id, contactName: contact?.name || contact?.phone || 'Cliente', byName: author.name, text: clip(text, 160) };
    const leitores: { id: string; name: string }[] = [];
    for (const u of alvos) {
      if (!(await this.canReceive(tenantId, u, conv))) continue;
      leitores.push(u);
      this.gateway.emitNoteAlert(tenantId, u.id, event);
    }
    if (!leitores.length) return;
    // leitura (docs/notas-internas.md#leitura): quem escreveu passa a ver "aguardando leitura de X";
    // vale também para quem está offline — o aviso volta quando a pessoa entrar
    await this.prisma.noteReceipt.createMany({ data: leitores.map((u) => ({ messageId, userId: u.id, userName: u.name, tenantId, conversationId: conv.id })), skipDuplicates: true });
    const m = await this.prisma.message.findUnique({ where: { id: messageId }, include: MESSAGE_INCLUDE });
    if (m) this.gateway.emitMessage(tenantId, this.present(m));
  }

  /** Marca como lidas as notas internas desta conversa endereçadas a esta pessoa e avisa quem escreveu. */
  async readNotes(tenantId: string, userId: string, conversationId: string) {
    const pendentes = await this.prisma.noteReceipt.findMany({ where: { tenantId, conversationId, userId, readAt: null }, select: { messageId: true } });
    if (!pendentes.length) return { read: 0 };
    await this.prisma.noteReceipt.updateMany({ where: { tenantId, conversationId, userId, readAt: null }, data: { readAt: new Date() } });
    const msgs = await this.prisma.message.findMany({ where: { id: { in: pendentes.map((p) => p.messageId) } }, include: MESSAGE_INCLUDE });
    for (const m of msgs) this.gateway.emitMessage(tenantId, this.present(m));
    return { read: pendentes.length };
  }

  /** Notas internas ainda não lidas por esta pessoa: reaparecem como aviso quando ela entra. */
  async pendingNotes(tenantId: string, userId: string) {
    const rows = await this.prisma.noteReceipt.findMany({
      where: { tenantId, userId, readAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { conversationId: true, message: { select: { text: true, authorName: true, conversation: { select: { contact: { select: { name: true, phone: true } } } } } } },
    });
    return rows.map((r) => ({ conversationId: r.conversationId, byName: r.message.authorName ?? 'Equipe', text: clip(r.message.text || '📷 Imagem', 160), contactName: r.message.conversation.contact.name || r.message.conversation.contact.phone }));
  }

  /** Nota interna do sistema (sem autor): o robô avisando a equipe. Nunca vai ao WhatsApp. */
  async systemNote(conversationId: string, text: string, content?: Prisma.InputJsonValue) {
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { id: true, tenantId: true } });
    const message = await this.prisma.message.create({
      data: { conversationId: conv.id, direction: 'out', type: 'text', status: 'delivered', text, internal: true, ...(content !== undefined && { content }) },
      include: { author: { select: { name: true } } },
    });
    this.gateway.emitMessage(conv.tenantId, this.present(message));
    return message;
  }

  /** Atualiza a ficha do contato. Campo vazio limpa — o atendente apaga o que não vale mais. */
  async updateContact(tenantId: string, contactId: string, input: { name?: string; email?: string; address?: string; document?: string; note1?: string; note2?: string; resubscribe?: true }) {
    const { resubscribe, ...data } = input;
    const limpo = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, typeof v === 'string' && !v.trim() ? null : v?.trim()]),
    );
    // CPF/CNPJ guardado só com dígitos; tamanho errado é recusado (vira cobrança recusada no Asaas depois)
    if (typeof limpo.document === 'string') {
      const doc = limpo.document.replace(/\D/g, '');
      if (!isCpfCnpjLength(doc)) throw new BadRequestException('CPF precisa ter 11 dígitos e CNPJ, 14.');
      limpo.document = doc;
    }
    // contato inexistente (ou de outro cliente) é 404, não erro interno
    // nome digitado na ficha manda; apagado, volta a aceitar o do WhatsApp. Só conta se mudou:
    // a ficha manda o nome junto mesmo quando a pessoa só mexeu no e-mail
    if ('name' in limpo) {
      const atual = await this.prisma.contact.findFirst({ where: { id: contactId, tenantId }, select: { name: true } });
      if (atual && atual.name === limpo.name) delete limpo.name;
      else (limpo as Record<string, unknown>).nameSource = limpo.name ? 'manual' : 'whatsapp';
    }
    // descadastro só sai por pedido explícito (o contato pediu ao atendente para voltar a receber)
    if (resubscribe) limpo.optOutAt = null;
    const contact = await this.prisma.contact.update({ where: { id: contactId, tenantId }, data: limpo }).catch((err) => {
      if (String((err as { code?: string })?.code) === 'P2025') throw new NotFoundException('Contato não encontrado');
      throw err;
    });
    // a ficha aparece no cabeçalho do chat: avisa quem está com a conversa aberta
    const convs = await this.prisma.conversation.findMany({ where: { contactId, tenantId }, select: { id: true } });
    for (const c of convs) {
      const full = await this.prisma.conversation.findUniqueOrThrow({ where: { id: c.id } });
      this.gateway.emitConversation(tenantId, full);
    }
    return contact;
  }

  async setStatus(
    tenantId: string,
    id: string,
    status: ConversationStatus,
    userId: string,
    /**
     * `internal`: atendimento interno, fora dos relatórios — resultado `none`, sem venda, e vai
     * para a auditoria. Quem chama já conferiu `conversations.close_internal`.
     */
    outcome?: { outcome: ConversationOutcome; value?: number; tagIds?: string[]; products?: string; items?: { description?: string; value: number }[]; notes?: string; closeNote?: string; closeReasonId?: string | null; internal?: boolean },
  ) {
    const interno = status === 'closed' && !!outcome?.internal;
    if (interno) outcome = { outcome: 'none', tagIds: outcome!.tagIds, closeReasonId: outcome!.closeReasonId, internal: true };
    // pagamento confirmado neste atendimento: já é venda; o "Comprou" absorve, o "Não comprou" não vale
    const pagos = status === 'closed' && !interno ? await this.pagosAbertos(id) : { ids: [] as string[], total: 0 };
    if (pagos.ids.length && outcome?.outcome === 'lost') {
      const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true } });
      throw new BadRequestException({ code: 'budget_paid', message: `Este atendimento tem pagamento confirmado (${pagos.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Encerre como “${s?.wonLabel ?? 'Comprou'}”.` });
    }
    // tags do encerramento: só as do tenant valem (id de outro cliente é ignorado em silêncio)
    const tagsFim = status === 'closed' ? await this.closingTags(tenantId, outcome?.tagIds) : [];
    // motivo: obrigatório quando há motivo ativo para o resultado (close-reasons.module.ts)
    const motivo = status === 'closed' ? await this.closeReasons.resolve(tenantId, outcome?.outcome, outcome?.closeReasonId, interno) : null;
    const nomesTags = tagsFim.map((t) => t.name).join(', ').slice(0, 500) || null;
    // venda em lista: o total é a soma dos itens, calculada aqui — não confia na conta do front
    // item só com valor (sem descrição) vale; linha vazia é descartada
    const itens = outcome?.outcome === 'won' ? outcome.items?.map((i) => ({ description: i.description?.trim() ?? '', value: Math.round(i.value * 100) / 100 })).filter((i) => i.description || i.value > 0) : undefined;
    if (itens?.length) {
      const total = Math.round(itens.reduce((a, i) => a + i.value * 100, 0)) / 100;
      const descricoes = itens.map((i) => i.description).filter(Boolean);
      outcome = { ...outcome!, value: total > 0 ? total : undefined, products: descricoes.length ? descricoes.join('; ').slice(0, 500) : outcome!.products };
    }
    // com orçamento pago, `value`/`items` são o que foi vendido A MAIS: o pago entra sozinho no total
    const adicional = outcome?.outcome === 'won' && outcome.value ? outcome.value : 0;
    const totalVenda = Math.round((adicional + (outcome?.outcome === 'won' ? pagos.total : 0)) * 100) / 100;
    // o desfecho só faz sentido ao encerrar; reabrir limpa, porque o atendimento continua
    const desfecho =
      status !== 'closed'
        ? { outcome: 'none' as const, outcomeValue: null, outcomeReason: null, outcomeAt: null, outcomeById: null }
        : outcome && outcome.outcome !== 'none'
          ? {
              outcome: outcome.outcome,
              outcomeValue: outcome.outcome === 'won' && totalVenda > 0 ? new Prisma.Decimal(totalVenda) : null,
              outcomeReason: motivo?.name ?? nomesTags,
              outcomeAt: new Date(),
              outcomeById: userId,
            }
          : {};

    const antes = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true, botPausedAt: true, ticketExempt: true } });
    // tags da conversa = do atendimento (transitórias): congeladas no evento e retiradas ao encerrar
    const transitorias = status === 'closed' ? await this.tagsDoAtendimento([id]) : new Map<string, { ids: string[]; stage: string | null }>();
    if (motivo?.requiresTag && !tagsFim.length && !transitorias.get(id)?.ids.length) {
      throw new BadRequestException({ code: 'close_reason_requires_tag', message: `O motivo “${motivo.name}” exige pelo menos uma tag no atendimento.` });
    }
    const conv = await this.prisma.conversation.update({
      where: { id, tenantId },
      data: {
        status,
        closedAt: status === 'closed' ? new Date() : null,
        // status mudou: o selo "respondida pelo celular" era daquele momento
        deviceReplyAt: null,
        // encerrar limpa a pausa do robô: o próximo atendimento começa normal
        ...(status === 'closed' && BOT_PAUSE_CLEAR),
        // reabrir em "in_progress" = quem reabriu assume; reabrir em "waiting" = volta para a fila
        ...(status === 'in_progress' && { assigneeId: userId }),
        ...(status === 'waiting' && { assigneeId: null }),
        ...desfecho,
        // último encerramento: sobrevive à reabertura (topo da conversa, aba Encerrado, filtro)
        ...(status === 'closed' && { lastClosedAt: new Date(), lastCloseOutcome: outcome?.outcome ?? 'none', lastCloseReasonId: motivo?.id ?? null }),
      },
    });
    // o desfecho vai copiado para o evento: reabrir limpa o da conversa, e o fechamento que
    // já entrou no relatório do mês não pode mudar depois
    const evento = await this.registrar({
      tenantId,
      conversationId: id,
      type: tipoDaTransicao(antes?.status, status),
      actorId: userId,
      fromStatus: antes?.status,
      toStatus: status,
      outcome: status === 'closed' ? (outcome?.outcome ?? 'none') : null,
      outcomeValue: conv.outcomeValue,
      reason: status === 'closed' ? (motivo?.name ?? nomesTags) : null,
      tagIds: tagsFim.map((t) => t.id),
      ...(status === 'closed' && {
        closeReasonId: motivo?.id ?? null,
        // observação livre só no resultado `lost` (interno já virou `none` acima)
        closeNote: outcome?.outcome === 'lost' ? outcome.closeNote?.trim().slice(0, 1000) || null : null,
        stageTagId: transitorias.get(id)?.stage ?? null,
        tagSnapshot: [...new Set([...(transitorias.get(id)?.ids ?? []), ...tagsFim.map((t) => t.id)])],
        // contato isento: encerra de verdade, mas fora dos relatórios (docs/contatos-isentos.md)
        ignoreInReports: interno || !!antes?.ticketExempt,
      }),
    });
    if (interno) await this.audit.record(tenantId, 'conversation.closed_internal', userId, [{ conversationId: id, data: { closeReasonId: motivo?.id ?? null, reason: motivo?.name ?? null } }]);
    if (status === 'closed') await this.limparTransitorias([id]);
    // o pagamento passa a fazer parte deste encerramento: a meta conta o encerramento, não os dois
    if (pagos.ids.length && outcome?.outcome === 'won') {
      await this.prisma.budget.updateMany({ where: { id: { in: pagos.ids }, closeEventId: null }, data: { closeEventId: evento.id } });
    }
    // venda: linha própria e imutável — é a base de conversão, ticket médio e desempenho por atendente.
    // Só o adicional: o orçamento pago já tem a linha dele (criada quando o pagamento caiu)
    if (status === 'closed' && outcome?.outcome === 'won' && adicional > 0) {
      const vendedor = (await this.prisma.user.findFirst({ where: { id: userId, tenantId }, select: { id: true } }))?.id ?? null;
      await this.prisma.sale.create({
        data: {
          tenantId,
          conversationId: id,
          contactId: conv.contactId,
          userId: vendedor,
          amount: new Prisma.Decimal(adicional),
          products: outcome.products?.trim() || null,
          items: itens?.length ? itens : undefined,
          notes: outcome.notes?.trim() || null,
          closedAt: conv.closedAt ?? new Date(),
        },
      });
    }
    if (status === 'closed' && antes?.botPausedAt) await this.registrar({ tenantId, conversationId: id, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    if (status === 'closed') await this.encerrarFluxosPausados([id]);
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Encerrar vários atendimentos numa tacada.
   *
   * Existe porque a fila de "Aguardando" acumula gente que nunca respondeu, e fechar uma por
   * uma é meia hora de cliques — na prática o atendente desistia e a fila virava ruído, o que
   * tira o sentido do próprio semáforo.
   *
   * O recorte de quem pode fechar o quê é feito **aqui**, não no guard: o guard olha
   * `:id` na rota e esta chamada traz uma lista no corpo. Então a cláusula repete as duas
   * regras da listagem — só números que a pessoa opera, e atendente comum só mexe no que é
   * dele ou está sem dono. Id de fora do recorte não dá erro, só não entra na conta; a
   * resposta diz quantos ficaram de fora para a tela poder avisar.
   *
   * Sem disparo de fluxo de propósito: um fluxo de encerramento aplicado a cinquenta conversas
   * é envio em massa, e isso tem (ou terá) tela própria, com limite diário e opt-out.
   */
  async closeMany(tenantId: string, viewer: Viewer, ids: string[], desfecho: { outcome: ConversationOutcome; tagIds?: string[]; closeReasonId?: string | null; internal?: boolean }) {
    const interno = !!desfecho.internal;
    if (interno) desfecho = { ...desfecho, outcome: 'none' };
    const pedidos = [...new Set(ids)];
    const escopo = numberFilter(viewer);
    let alvos = await this.prisma.conversation.findMany({
      where: {
        id: { in: pedidos },
        tenantId,
        // já encerrada não é erro nem reencerra: fechar duas vezes mudaria a data e estragaria
        // o tempo de atendimento no relatório
        status: { not: 'closed' },
        // conversa livre não tem atendimento para encerrar; aparece em "Atendendo" e entraria na seleção
        NOT: LIVRE,
        ...(escopo && { numberId: escopo }),
        // departamento e posse usam OR: cada um no seu item do AND para não se sobrescreverem
        AND: [departmentWhere(viewer) ?? {}, may(viewer, 'conversations.view_all') ? {} : { OR: [{ assigneeId: viewer.id }, { assigneeId: null }] }],
      },
      select: { id: true, status: true, botPausedAt: true, lastClosedAt: true, ticketExempt: true },
    });
    // com pagamento confirmado no atendimento, fica de fora: em massa não dá para absorver o
    // pagamento (valor é por conversa) e "Não comprou" com dinheiro recebido seria furo. Uma a uma
    let comPagamento = 0;
    if (!interno && alvos.length) {
      const pagos = await this.prisma.budget.findMany({ where: { conversationId: { in: alvos.map((a) => a.id) }, status: 'PAID', closeEventId: null }, select: { conversationId: true, paidAt: true } });
      const bloqueadas = new Set(pagos.filter((b) => { const a = alvos.find((x) => x.id === b.conversationId); return !a?.lastClosedAt || (b.paidAt && b.paidAt > a.lastClosedAt); }).map((b) => b.conversationId));
      comPagamento = bloqueadas.size;
      alvos = alvos.filter((a) => !bloqueadas.has(a.id));
    }
    if (!alvos.length) return { closed: 0, ignored: pedidos.length, withPayment: comPagamento };

    const idsAlvo = alvos.map((a) => a.id);
    const tagsFim = await this.closingTags(tenantId, desfecho.tagIds);
    const nomesTags = tagsFim.map((t) => t.name).join(', ').slice(0, 500) || null;
    const motivo = await this.closeReasons.resolve(tenantId, desfecho.outcome, desfecho.closeReasonId, interno);
    const transitorias = await this.tagsDoAtendimento(idsAlvo);
    const semTag = motivo?.requiresTag && !tagsFim.length ? idsAlvo.filter((id) => !transitorias.get(id)?.ids.length).length : 0;
    if (semTag) throw new BadRequestException({ code: 'close_reason_requires_tag', message: `O motivo “${motivo!.name}” exige tag: ${semTag} atendimento(s) selecionado(s) estão sem nenhuma. Escolha uma tag para aplicar a todos.` });
    // mesma razão do `registrar`: dono do sistema não tem linha em `users` deste tenant
    const ator = (await this.prisma.user.findFirst({ where: { id: viewer.id, tenantId }, select: { id: true } }))?.id ?? null;
    await this.prisma.conversation.updateMany({
      where: { id: { in: idsAlvo } },
      data: {
        status: 'closed',
        closedAt: new Date(),
        ...BOT_PAUSE_CLEAR,
        // valor de venda não entra em massa: ele é por conversa, e um número repetido em
        // cinquenta atendimentos inflaria o faturamento do relatório
        outcome: desfecho.outcome,
        outcomeReason: motivo?.name ?? nomesTags,
        outcomeAt: new Date(),
        outcomeById: viewer.id,
        lastClosedAt: new Date(),
        lastCloseOutcome: desfecho.outcome,
        lastCloseReasonId: motivo?.id ?? null,
      },
    });

    await this.prisma.conversationEvent.createMany({
      // "em massa" fica no registro: na auditoria, trinta encerramentos no mesmo segundo
      // precisam ser distinguíveis de trinta atendimentos de verdade
      data: alvos.map((a) => ({
        tenantId,
        conversationId: a.id,
        type: 'closed' as const,
        actorId: ator,
        fromStatus: a.status,
        toStatus: 'closed' as const,
        outcome: desfecho.outcome,
        reason: [motivo?.name ?? nomesTags, 'encerrado em massa'].filter(Boolean).join(' · '),
        tagIds: tagsFim.map((t) => t.id),
        closeReasonId: motivo?.id ?? null,
        stageTagId: transitorias.get(a.id)?.stage ?? null,
        tagSnapshot: [...new Set([...(transitorias.get(a.id)?.ids ?? []), ...tagsFim.map((t) => t.id)])],
        // contato isento: o encerramento existe (a conversa segue o fluxo), mas não é relatório
        ignoreInReports: interno || a.ticketExempt,
      })),
    });
    if (interno) await this.audit.record(tenantId, 'conversation.closed_internal', ator, idsAlvo.map((conversationId) => ({ conversationId, data: { closeReasonId: motivo?.id ?? null, reason: motivo?.name ?? null, bulk: true } })));
    await this.limparTransitorias(idsAlvo);
    const pausadas = alvos.filter((a) => a.botPausedAt);
    if (pausadas.length) {
      await this.prisma.conversationEvent.createMany({
        data: pausadas.map((a) => ({ tenantId, conversationId: a.id, type: 'bot_resumed' as const, reason: BOT_RESUMED_ON_CLOSE })),
      });
    }

    await this.encerrarFluxosPausados(idsAlvo);
    // cada conversa precisa ir pelo socket: quem está com o painel aberto vê a fila esvaziar
    const fechadas = await this.prisma.conversation.findMany({ where: { id: { in: idsAlvo } } });
    for (const c of fechadas) this.gateway.emitConversation(tenantId, c);
    this.log.log(`${fechadas.length} atendimento(s) encerrados em massa por ${viewer.id}`);
    return { closed: fechadas.length, ignored: pedidos.length - fechadas.length, withPayment: comPagamento };
  }

  /** Tags escolhidas no encerramento, recortadas pelo tenant e na ordem do pedido. Só de transição: marcam o atendimento. */
  private async closingTags(tenantId: string, ids?: string[]) {
    const pedidos = [...new Set(ids ?? [])];
    if (!pedidos.length) return [];
    const tags = await this.prisma.tag.findMany({ where: { tenantId, kind: 'transition', id: { in: pedidos } }, select: { id: true, name: true } });
    return pedidos.map((id) => tags.find((t) => t.id === id)).filter((t): t is { id: string; name: string } => !!t);
  }

  /**
   * Tags do encerramento também entram na conversa: é por elas que a lista de "Encerradas" e o
   * relatório filtram. Soma às que já existem, sem mexer na principal (etapa do Kanban).
   * Quem chama emite a conversa pelo socket depois.
   */
  /**
   * Tags da conversa por conversa (ids) e a etapa do Kanban (principal) — o que o atendimento
   * tinha ao encerrar. Vai para o evento `closed` (`tagSnapshot`, `stageTagId`).
   */
  private async tagsDoAtendimento(conversationIds: string[]) {
    const rows = await this.prisma.conversationTag.findMany({ where: { conversationId: { in: conversationIds } }, select: { conversationId: true, tagId: true, isPrimary: true } });
    const out = new Map<string, { ids: string[]; stage: string | null }>();
    for (const r of rows) {
      const e = out.get(r.conversationId) ?? { ids: [], stage: null };
      e.ids.push(r.tagId);
      if (r.isPrimary) e.stage = r.tagId;
      out.set(r.conversationId, e);
    }
    return out;
  }

  /**
   * Tags TRANSITÓRIAS: as da conversa são do atendimento — inclusive a etapa do Kanban. Encerrou,
   * saem (já congeladas no evento): não faz sentido continuar "Em negociação" depois de concluído,
   * nem o atendimento seguinte herdar as do anterior. As permanentes são as do contato (📌).
   */
  private async limparTransitorias(conversationIds: string[]) {
    await this.prisma.conversationTag.deleteMany({ where: { conversationId: { in: conversationIds } } });
    // o card some do quadro (encerrado não fica em etapa)
    const t = await this.prisma.conversation.findFirst({ where: { id: { in: conversationIds } }, select: { tenantId: true } });
    if (t) this.gateway.emitKanban(t.tenantId);
  }

  // ---------- robô pausado na conversa ----------

  /**
   * Encerrar o atendimento libera a pausa — e o fluxo congelado nela não pode ficar pendurado
   * esperando um "continuar" que não vai vir. (Run rodando/esperando é encerrado pelo próprio
   * motor no próximo passo, que vê a conversa fechada.)
   */
  private async encerrarFluxosPausados(conversationIds: string[]) {
    const r = await this.prisma.flowRun.updateMany({
      where: { conversationId: { in: conversationIds }, status: 'paused' },
      data: { status: 'stopped', endedAt: new Date(), error: 'conversa encerrada', pausedFrom: null },
    });
    if (r.count) await this.prisma.conversation.updateMany({ where: { id: { in: conversationIds } }, data: { activeFlowRunId: null } });
  }

  /**
   * Grava a pausa (quem parou o fluxo em andamento e agenda o fim é o `FlowEngineService.pauseBot`).
   * Pausar de novo com a pausa ativa troca a duração e conta a partir de agora.
   */
  async setBotPause(tenantId: string, id: string, by: { id: string }, minutes: number | null) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada: não há fluxo para pausar.');
    // mesma regra do `registrar`: dono do sistema não tem linha em `users` deste tenant
    const actorId = (await this.prisma.user.findFirst({ where: { id: by.id, tenantId }, select: { id: true } }))?.id ?? null;
    const now = new Date();
    const until = minutes ? new Date(now.getTime() + minutes * 60_000) : null;
    const updated = await this.prisma.conversation.update({ where: { id }, data: { botPausedAt: now, botPausedById: actorId, botPausedUntil: until } });
    // duração (e não o horário) no texto: o histórico não sabe o fuso de quem lê
    await this.registrar({ tenantId, conversationId: id, type: 'bot_paused', actorId, reason: minutes ? `por ${minutes % 60 ? `${minutes} min` : `${minutes / 60} h`}` : 'até retomar manualmente' });
    this.gateway.emitConversation(tenantId, updated);
    return updated;
  }

  /**
   * Retoma o robô. `by` nulo = fim automático do tempo. `pausedAt` (job do fim automático):
   * só retoma se a pausa ainda é a mesma — pausar de novo deixa o job antigo sem efeito.
   * Não retoma a execução interrompida: a próxima mensagem do contato segue as regras de entrada.
   */
  async clearBotPause(tenantId: string, id: string, by: { id: string } | null, pausedAt?: Date) {
    const r = await this.prisma.conversation.updateMany({
      where: { id, tenantId, ...(pausedAt ? { botPausedAt: pausedAt } : { botPausedAt: { not: null } }) },
      data: BOT_PAUSE_CLEAR,
    });
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) {
      // job do fim automático de conversa que foi apagada: nada a fazer
      if (!by) return null;
      throw new NotFoundException('Conversa não encontrada');
    }
    if (r.count === 0) return conv;
    await this.registrar({ tenantId, conversationId: id, type: 'bot_resumed', actorId: by?.id, reason: by ? null : 'fim do tempo de pausa' });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  // ---------- histórico (auditoria) ----------

  /**
   * Grava o que aconteceu com o atendimento.
   *
   * Não é try/catch de propósito: auditoria que engole o próprio erro é pior que auditoria
   * nenhuma, porque o relatório fica plausível e errado. Se não deu para registrar, a ação
   * falha e aparece.
   */
  /**
   * Último da equipe que mandou mensagem neste atendimento (desde o encerramento anterior).
   * Não é o dono da conversa: o dono fica de um atendimento para o outro, e atendimento que só o
   * robô respondeu não é de ninguém.
   */
  private async quemAtendeu(conversationId: string): Promise<string | null> {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { tenantId: true } });
    if (!conv) return null;
    const anterior = await this.prisma.conversationEvent.findFirst({ where: { conversationId, type: 'closed' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const m = await this.prisma.message.findFirst({
      where: { conversationId, direction: 'out', internal: false, author: { tenantId: conv.tenantId }, ...(anterior && { createdAt: { gt: anterior.createdAt } }) },
      orderBy: { createdAt: 'desc' },
      select: { authorId: true },
    });
    return m?.authorId ?? null;
  }

  /**
   * A conversa saiu de "encerrada" sem evento: o fluxo de encerramento (`startOnClose`, pesquisa /
   * pós-venda) ou o aviso ao contato reabriram só para falar. O último evento que mudou o status
   * ainda é o encerramento — o atendimento já foi contado e tem o desfecho de quem encerrou.
   */
  private async reaberturaSilenciosa(conversationId: string): Promise<boolean> {
    const ultimo = await this.prisma.conversationEvent.findFirst({ where: { conversationId, toStatus: { not: null } }, orderBy: { createdAt: 'desc' }, select: { toStatus: true } });
    return ultimo?.toStatus === 'closed';
  }

  /**
   * Fecha de novo depois do fluxo de encerramento **sem** registrar outro `closed` e sem tocar no
   * desfecho (`lastClose*`): antes (até 16/11/2026) cada encerramento com fluxo virava dois
   * atendimentos nos relatórios — 2.735 em 7 dias — e o segundo apagava o resultado e o motivo.
   */
  private async fecharDeNovo(conversationId: string) {
    const conv = await this.prisma.conversation.update({ where: { id: conversationId }, data: { status: 'closed', closedAt: new Date(), deviceReplyAt: null, ...BOT_PAUSE_CLEAR } });
    await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(conv.tenantId, conv);
    return conv;
  }

  private async registrar(e: {
    tenantId: string;
    conversationId: string;
    type: ConversationEventType;
    actorId?: string | null;
    targetId?: string | null;
    fromStatus?: ConversationStatus | null;
    toStatus?: ConversationStatus | null;
    outcome?: ConversationOutcome | null;
    outcomeValue?: Prisma.Decimal | null;
    reason?: string | null;
    tagIds?: string[];
    closeReasonId?: string | null;
    stageTagId?: string | null;
    tagSnapshot?: string[];
    ignoreInReports?: boolean;
    viaFlow?: string | null;
  }, db: Prisma.TransactionClient = this.prisma) {
    // super_admin não tem linha em `users` deste tenant: entra como sistema, senão a FK quebra
    const actorId = e.actorId && (await db.user.findFirst({ where: { id: e.actorId, tenantId: e.tenantId }, select: { id: true } })) ? e.actorId : null;
    return db.conversationEvent.create({ data: { ...e, actorId }, select: { id: true } });
  }

  /**
   * Orçamentos PAGOS deste atendimento que ainda não entraram num encerramento
   * (docs/orcamentos.md#venda). O pagamento já é venda do atendente desde que caiu; o
   * encerramento "Comprou" absorve (`closeEventId`) em vez de somar de novo, e "Não comprou" é
   * recusado — atendimento perdido com dinheiro recebido seria furo no relatório.
   * Só os pagos depois do encerramento anterior: pagamento antigo não entra num atendimento novo.
   */
  async pagosAbertos(conversationId: string) {
    const anterior = await this.prisma.conversationEvent.findFirst({ where: { conversationId, type: 'closed' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const pagos = await this.prisma.budget.findMany({
      where: { conversationId, status: 'PAID', closeEventId: null, ...(anterior && { paidAt: { gt: anterior.createdAt } }) },
      select: { id: true, totalValue: true },
    });
    const total = Math.round(pagos.reduce((a, b) => a + Number(b.totalValue) * 100, 0)) / 100;
    return { ids: pagos.map((b) => b.id), total };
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
   * Tags do atendimento. A principal (coluna no Kanban) sobrevive à troca enquanto continuar
   * na lista; se saiu — ou se ainda não havia — a primeira tag de coluna, na ordem do quadro,
   * assume. Sem isso, marcar uma etapa pelo chat não moveria o card.
   * Tag nova tira as opostas diretas dela (`tags/conflicts.ts`) — vale para quem chamar a API
   * sem passar pela tela.
   * Só tag de TRANSIÇÃO entra no atendimento; uma permanente que já estava (de antes da
   * separação dos tipos) pode continuar, mas não se coloca nova.
   */
  async setTags(tenantId: string, id: string, tagIds: string[]) {
    await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId } });
    // só tags deste tenant: o id vem do corpo da requisição
    const pedidas = await this.prisma.tag.findMany({
      where: { id: { in: [...new Set(tagIds)] }, tenantId },
      select: { id: true, isKanban: true, kind: true },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    await this.prisma.$transaction(async (tx) => {
      await this.lockConversation(tx, id);
      const antes = (await tx.conversationTag.findMany({ where: { conversationId: id }, select: { tagId: true } })).map((t) => t.tagId);
      // ordem do pedido (a última marcada vence), não a do Kanban
      const ordem = [...new Set(tagIds)].filter((t) => pedidas.some((p) => p.id === t && (p.kind === 'transition' || antes.includes(t))));
      const ficam = new Set(resolveConflicts(antes, ordem, await conflictMap(tx, ordem)));
      const validas = pedidas.filter((t) => ficam.has(t.id));
      const atual = await tx.conversationTag.findFirst({ where: { conversationId: id, isPrimary: true }, select: { tagId: true } });
      // etapa do atendimento é de transição (permanente-coluna vale pelo contato)
      const principal = atual && validas.some((t) => t.id === atual.tagId) ? atual.tagId : validas.find((t) => t.isKanban && t.kind === 'transition')?.id ?? null;
      await tx.conversationTag.deleteMany({ where: { conversationId: id } });
      await tx.conversationTag.createMany({ data: validas.map((t) => ({ conversationId: id, tagId: t.id, isPrimary: t.id === principal })) });
    });
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id }, include: { tags: { include: { tag: true } } } });
    // o Kanban e as outras telas abertas precisam ver a etapa mudar
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Troca a tag principal — é o "mover card" do Kanban. A antiga continua no atendimento,
   * rebaixada a secundária; a nova entra se ainda não estava. `null` tira da etapa.
   * Só tag de coluna (`isKanban`) pode ser principal: as outras não têm onde aparecer no quadro.
   *
   * Coluna PERMANENTE (docs/06-modelo-de-dados.md#tags): a tag vai para o contato — tirando a
   * outra permanente-coluna dele (o card só fica numa) e as opostas — e o atendimento perde a
   * etapa (senão a etapa, que tem prioridade, seguraria o card na coluna antiga). `null` ("Sem
   * etapa"): tira a etapa e as permanentes-coluna do contato; as demais tags dele ficam.
   */
  async setPrimaryTag(tenantId: string, id: string, tagId: string | null) {
    const conversa = await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId }, select: { contactId: true } });
    const tag = tagId ? await this.prisma.tag.findFirst({ where: { id: tagId, tenantId }, select: { isKanban: true, kind: true } }) : null;
    if (tagId) {
      if (!tag) throw new NotFoundException('Tag não encontrada');
      if (!tag.isKanban) throw new BadRequestException('Essa tag não é uma etapa do Kanban');
    }
    const colunasDoContato = { contactId: conversa.contactId, tag: { tenantId, isKanban: true, kind: 'permanent' as const } };
    await this.prisma.$transaction(async (tx) => {
      await this.lockConversation(tx, id);
      await tx.conversationTag.updateMany({ where: { conversationId: id, isPrimary: true }, data: { isPrimary: false } });
      if (!tagId) {
        await tx.contactTag.deleteMany({ where: colunasDoContato });
      } else if (tag!.kind === 'permanent') {
        const jaTinha = await tx.contactTag.count({ where: { contactId: conversa.contactId, tagId } });
        const opostas = jaTinha ? [] : [...((await conflictMap(tx, [tagId])).get(tagId) ?? [])];
        await tx.contactTag.deleteMany({ where: { OR: [{ ...colunasDoContato, tagId: { not: tagId } }, { contactId: conversa.contactId, tagId: { in: opostas } }] } });
        await tx.contactTag.upsert({ where: { contactId_tagId: { contactId: conversa.contactId, tagId } }, create: { contactId: conversa.contactId, tagId }, update: {} });
      } else {
        // mover o card para uma etapa que ainda não estava tira as opostas diretas dela
        const jaTinha = await tx.conversationTag.count({ where: { conversationId: id, tagId } });
        const opostas = jaTinha ? [] : [...((await conflictMap(tx, [tagId])).get(tagId) ?? [])];
        if (opostas.length) await tx.conversationTag.deleteMany({ where: { conversationId: id, tagId: { in: opostas } } });
        await tx.conversationTag.upsert({
          where: { conversationId_tagId: { conversationId: id, tagId } },
          create: { conversationId: id, tagId, isPrimary: true },
          update: { isPrimary: true },
        });
      }
    });
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id }, include: { tags: { include: { tag: true } } } });
    this.gateway.emitConversation(tenantId, conv);
    // tag do contato mudou: as outras conversas dele (e o quadro) também
    if (tag?.kind === 'permanent' || !tagId) {
      const outras = await this.prisma.conversation.findMany({ where: { contactId: conversa.contactId, id: { not: id } } });
      for (const c of outras) this.gateway.emitConversation(tenantId, c);
      this.gateway.emitKanban(tenantId);
    }
    return conv;
  }

  /**
   * Trava a linha da conversa até o fim da transação. Duas abas movendo o mesmo card ao mesmo
   * tempo, sem isto, podiam terminar com duas tags principais — o atendimento em duas colunas.
   */
  private async lockConversation(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw(Prisma.sql`SELECT 1 FROM "conversations" WHERE "id" = ${id} FOR UPDATE`);
  }

  /**
   * Tags da pessoa (valem para todas as conversas dela). Só tag PERMANENTE entra nova; uma de
   * transição que já estava no contato (de antes da separação dos tipos) pode continuar.
   */
  async setContactTags(tenantId: string, contactId: string, tagIds: string[]) {
    await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    // só tags deste tenant, na ordem do pedido; tag nova tira as opostas diretas dela
    const doTenant = new Map((await this.prisma.tag.findMany({ where: { id: { in: [...new Set(tagIds)] }, tenantId }, select: { id: true, kind: true } })).map((t) => [t.id, t.kind]));
    await this.prisma.$transaction(async (tx) => {
      const antes = (await tx.contactTag.findMany({ where: { contactId }, select: { tagId: true } })).map((t) => t.tagId);
      const pedidas = [...new Set(tagIds)].filter((t) => doTenant.get(t) === 'permanent' || (doTenant.has(t) && antes.includes(t)));
      const ficam = resolveConflicts(antes, pedidas, await conflictMap(tx, pedidas));
      await tx.contactTag.deleteMany({ where: { contactId } });
      await tx.contactTag.createMany({ data: ficam.map((tagId) => ({ contactId, tagId })) });
    });
    const convs = await this.prisma.conversation.findMany({ where: { contactId } });
    for (const c of convs) this.gateway.emitConversation(tenantId, c);
    return this.prisma.contact.findUnique({ where: { id: contactId }, include: { tags: { include: { tag: true } } } });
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

/**
 * Que nome dar à mudança de status. Reabrir é o caso que importa: sem ele, um atendimento
 * fechado e reaberto apareceria como dois encerramentos no relatório.
 */
const BOT_RESUMED_ON_CLOSE = 'atendimento encerrado';

/** Nome do arquivo baixado quando a mensagem não trouxe um: "video.mp4", "documento.txt". */
export function nomePadrao(type: string, key: string): string {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(key)?.[1];
  const base = ({ image: 'imagem', audio: 'audio', video: 'video', sticker: 'figurinha' } as Record<string, string>)[type] ?? 'documento';
  return ext ? `${base}.${ext}` : base;
}

export function tipoDaTransicao(de: ConversationStatus | null | undefined, para: ConversationStatus): ConversationEventType {
  if (para === 'closed') return 'closed';
  if (de === 'closed') return 'reopened';
  return para === 'in_progress' ? 'claimed' : 'released';
}

/**
 * Desde quando o contato espera resposta, ao chegar mais uma mensagem dele.
 *
 * Cinco mensagens seguidas são **uma** espera só, e quem mede o atraso é a primeira: trocar
 * pela mais recente zeraria o relógio a cada "oi?" do cliente — justamente quem está sendo
 * mais ignorado apareceria como o mais recente.
 */
export function inicioDaEspera(atual: Date | null, chegada: Date): Date {
  return atual ?? chegada;
}

/** Conteúdo estruturado → texto, para encaminhar o que o provider não manda no formato original. */
export function textoParaEncaminhar(text: string | null, content: MessageContent | null): string | undefined {
  if (content?.kind === 'location') {
    const titulo = [content.name, content.address].filter(Boolean).join(' — ');
    const link = `https://www.google.com/maps?q=${content.lat},${content.lng}`;
    return [text, titulo && `📍 ${titulo}`, link].filter(Boolean).join('\n');
  }
  if (content?.kind === 'contacts') {
    const linhas = content.contacts.map((c) => `👤 ${c.name}${c.phones.length ? `\n${c.phones.map((p) => `+${p.replace(/^\+/, '')}`).join('\n')}` : ''}`);
    return [text, ...linhas].filter(Boolean).join('\n\n');
  }
  return text?.trim() || undefined;
}

/** Texto do histórico: "Vendas → Suporte", "Sem departamento → Vendas". */
export function departmentChangeReason(from?: string | null, to?: string | null) {
  return `${from ?? 'Sem departamento'} → ${to ?? 'Sem departamento'}`;
}

/**
 * Texto do evento de auditoria. Diz O QUE foi apagado e ONDE, nunca o conteúdo: o histórico do
 * atendimento é aberto a quem vê a conversa, e o original é só para `conversations.view_deleted`.
 */
function motivoDaExclusao(m: { internal: boolean; direction: MessageDirection; authorId: string | null; externalId: string | null; deletedForEveryone: boolean }, cancelled: boolean) {
  if (m.internal) return 'Nota interna';
  if (m.direction === 'in') return 'Mensagem recebida do contato · apagada só no painel';
  const quem = m.authorId ? 'Mensagem enviada pela equipe' : 'Mensagem enviada pela automação';
  if (cancelled) return `${quem} · envio cancelado antes de sair`;
  if (m.deletedForEveryone) return `${quem} · apagada também no WhatsApp do contato`;
  return m.externalId ? `${quem} · apagada só no painel (continua no WhatsApp do contato)` : `${quem} · não tinha chegado ao contato`;
}
