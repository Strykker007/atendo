import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, ScheduledMessageStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthUser } from '../auth/current-user.decorator';
import { numberFilter } from '../auth/number-scope';
import { departmentWhere } from '../auth/department-scope';
import { ConversationsService } from '../conversations/conversations.service';
import { ConversationNotesService } from '../conversations/conversation-notes.service';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { ConversationLifecycleService } from '../conversations/conversation-lifecycle.service';
import { NumbersService } from '../whatsapp/numbers.service';
import { renderTemplatePreview, type TemplateChoice } from '@atendo/shared';
import { clip } from '../../common/clip';

/** Antecedência mínima: menos que isso é "enviar agora". */
export const SCHEDULE_MIN_AHEAD_MS = 60_000;
/** Até quando dá para agendar. */
export const SCHEDULE_MAX_AHEAD_DAYS = 365;
/** Quantas vencidas cada rodada do job envia (o resto fica para o minuto seguinte). */
const BATCH = 100;
const META_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ScheduledMediaType = 'image' | 'audio' | 'video' | 'document';

export interface ScheduleInput {
  content: string;
  scheduledFor: Date;
  mediaKey?: string;
  mediaType?: ScheduledMediaType;
  mediaName?: string;
  mediaMime?: string;
  /** template aprovado (API oficial): conferido agora, preenchido na hora do envio */
  template?: TemplateChoice;
}

const USER_SELECT = { user: { select: { id: true, name: true } } } as const;

/** Filtros da tela "Mensagens agendadas" (todas as conversas). */
export interface ScheduledListQuery {
  /** padrão `pending`; `all` = todos os status */
  status?: ScheduledMessageStatus | 'all';
  /** quem agendou (só para quem vê as de todos) */
  userId?: string;
  numberId?: string;
  /** intervalo do horário agendado */
  from?: Date;
  to?: Date;
  /** nome/telefone do contato ou trecho do texto */
  q?: string;
  page?: number;
}
const PAGE_SIZE = 50;

/** Ver as agendadas de toda a equipe: quem vê todas as conversas (admin, gerente). Os outros veem as próprias. */
const seesAll = (u: AuthUser) => u.role === 'super_admin' || !!u.permissions?.includes('conversations.view_all');

/**
 * Mensagens agendadas pelo atendente (docs/agendamento-de-mensagens.md).
 *
 * Na hora, a mensagem sai pelo MESMO caminho do chat (`ConversationsService.send`), como se
 * quem agendou tivesse apertado Enviar: quota, janela da Meta, "responder = assumir",
 * variáveis e ledger valem igual. O que não puder sair vira `failed` com o motivo — nunca
 * some em silêncio.
 */
@Injectable()
export class ScheduledMessagesService {
  private readonly logger = new Logger(ScheduledMessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly notes: ConversationNotesService,
    private readonly gateway: ConversationsGateway,
    private readonly numbers: NumbersService,
  ) {}

  /** Pendentes e as que falharam (para a pessoa ver o motivo), da mais próxima para a mais distante. */
  list(tenantId: string, conversationId: string) {
    return this.prisma.scheduledMessage.findMany({
      where: { tenantId, conversationId, status: { in: ['pending', 'failed'] } },
      orderBy: { scheduledFor: 'asc' },
      include: USER_SELECT,
      take: 100,
    });
  }

  /**
   * Todas as agendadas do tenant, com filtros — a tela "Mensagens agendadas". Quem não vê todas
   * as conversas só vê o que ele mesmo agendou; o recorte por número e departamento vale sempre.
   */
  async listAll(u: AuthUser, q: ScheduledListQuery) {
    const status = q.status ?? 'pending';
    const numeros = numberFilter(u);
    const texto = q.q?.trim();
    const digitos = texto?.replace(/\D/g, '') ?? '';
    const conversation: Prisma.ConversationWhereInput = {
      ...(numeros && { numberId: numeros }),
      ...(q.numberId && { AND: [{ numberId: q.numberId }] }),
      ...departmentWhere(u),
    };
    const where: Prisma.ScheduledMessageWhereInput = {
      tenantId: u.tenantId,
      ...(status !== 'all' && { status }),
      ...(seesAll(u) ? (q.userId && { userId: q.userId }) : { userId: u.id }),
      ...((q.from || q.to) && { scheduledFor: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }),
      conversation,
      ...(texto && {
        OR: [
          { content: { contains: texto, mode: 'insensitive' } },
          { contact: { name: { contains: texto, mode: 'insensitive' } } },
          ...(digitos.length >= 3 ? [{ contact: { phone: { contains: digitos } } }] : []),
        ],
      }),
    };
    const page = Math.max(1, q.page ?? 1);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.scheduledMessage.count({ where }),
      this.prisma.scheduledMessage.findMany({
        where,
        // pendentes: a próxima primeiro; histórico (enviadas, canceladas): a mais recente primeiro
        orderBy: { scheduledFor: status === 'pending' || status === 'failed' ? 'asc' : 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          ...USER_SELECT,
          contact: { select: { id: true, name: true, phone: true } },
          conversation: { select: { id: true, status: true, number: { select: { id: true, label: true, color: true } } } },
        },
      }),
    ]);
    return { total, page, pageSize: PAGE_SIZE, rows };
  }

  /** Cancelar pela tela geral: a conversa sai da linha; quem não vê todas só cancela as próprias. */
  async cancelById(u: AuthUser, id: string) {
    const row = await this.prisma.scheduledMessage.findFirst({ where: { id, tenantId: u.tenantId, ...(seesAll(u) ? {} : { userId: u.id }) }, select: { conversationId: true } });
    if (!row) throw new NotFoundException('Agendamento não encontrado');
    return this.cancel(u.tenantId, u.id, row.conversationId, id);
  }

  async create(tenantId: string, userId: string, conversationId: string, input: ScheduleInput) {
    const achada = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, include: { number: true } });
    if (!achada) throw new NotFoundException('Conversa não encontrada');
    // janela e provider do número de ENVIO (docs/troca-de-numero.md)
    const conv = await this.conversations.comCanal(achada);
    // template (docs/agendamento-de-mensagens.md#template): só API oficial; existe aprovado no número
    // de envio AGORA (na hora sai do mesmo número, conferido de novo). `content` vira a prévia
    const tpl = input.template ? await this.templatePreview(conv.number, input.template) : null;
    const content = tpl ? tpl.preview : input.content.trim();
    if (!content && !input.mediaKey) throw new BadRequestException('Escreva a mensagem ou anexe um arquivo');
    if (tpl && input.mediaKey) throw new BadRequestException('Template não leva anexo separado: a mídia vai no cabeçalho do template.');
    if (input.mediaKey && !input.mediaKey.startsWith(`media/${tenantId}/`)) throw new BadRequestException('mediaKey inválida');
    if (input.mediaKey && !input.mediaType) throw new BadRequestException('Informe o tipo do anexo');

    const when = input.scheduledFor.getTime();
    if (Number.isNaN(when)) throw new BadRequestException('Data inválida');
    if (when < Date.now() + SCHEDULE_MIN_AHEAD_MS) throw new BadRequestException('Escolha um horário pelo menos 1 minuto à frente');
    if (when > Date.now() + SCHEDULE_MAX_AHEAD_DAYS * 86_400_000) throw new BadRequestException(`Dá para agendar até ${SCHEDULE_MAX_AHEAD_DAYS} dias à frente`);

    // mesma regra do envio: conversa de outra pessoa não recebe mensagem em nome dela
    if (conv.assigneeId && conv.assigneeId !== userId) {
      throw new ConflictException('Outra pessoa está atendendo esta conversa. Transfira para você antes de agendar.');
    }
    // Meta: fora da janela de 24h só template — com template agendado, a janela não importa
    if (conv.number.provider === 'meta' && !tpl) {
      const fim = conv.lastInboundAt ? conv.lastInboundAt.getTime() + META_WINDOW_MS : 0;
      if (when >= fim) {
        const ate = await this.formatWhen(tenantId, new Date(fim));
        throw new BadRequestException(fim > Date.now()
          ? `Neste número (API oficial) só dá para mandar mensagem livre até ${ate} — 24h depois da última mensagem do cliente.`
          : 'Janela de 24h da Meta expirou: neste número só sai template aprovado.');
      }
    }

    const row = await this.prisma.scheduledMessage.create({
      data: {
        tenantId,
        conversationId,
        contactId: conv.contactId,
        userId,
        content,
        mediaKey: input.mediaKey,
        mediaType: input.mediaType,
        mediaName: input.mediaName,
        mediaMime: input.mediaMime,
        ...(tpl && { template: input.template as unknown as Prisma.InputJsonValue }),
        scheduledFor: input.scheduledFor,
      },
      include: USER_SELECT,
    });
    this.gateway.emitScheduledMessages(tenantId, conversationId);
    return row;
  }

  /** Cancela uma pendente; falhada é só dispensada da lista (mesmo status final). */
  async cancel(tenantId: string, userId: string, conversationId: string, id: string) {
    const r = await this.prisma.scheduledMessage.updateMany({
      where: { id, tenantId, conversationId, status: { in: ['pending', 'failed'] } },
      data: { status: 'cancelled', cancelledAt: new Date(), cancelledById: userId },
    });
    if (r.count === 0) throw new NotFoundException('Agendamento não encontrado ou já enviado');
    this.gateway.emitScheduledMessages(tenantId, conversationId);
    return { ok: true };
  }

  /** "21/10 09:00" no fuso do cliente. */
  private async formatWhen(tenantId: string, date: Date) {
    const tz = (await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { timezone: true } }))?.timezone || 'America/Sao_Paulo';
    return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date).replace(',', '');
  }

  /** Job de 1 minuto: envia as vencidas. */
  async runDue(now = new Date()) {
    const due = await this.prisma.scheduledMessage.findMany({
      where: { status: 'pending', scheduledFor: { lte: now } },
      orderBy: { scheduledFor: 'asc' },
      take: BATCH,
    });
    for (const s of due) await this.dispatch(s.id);
    return due.length;
  }

  private async dispatch(id: string) {
    // reler: pode ter sido cancelada entre a busca e agora
    const s = await this.prisma.scheduledMessage.findUnique({ where: { id }, include: { conversation: { select: { status: true } } } });
    if (!s || s.status !== 'pending') return;
    try {
      // conversa encerrada: quem agendou está "voltando a falar" com o cliente — reabre com ele
      if (s.conversation.status === 'closed') await this.lifecycle.setStatus(s.tenantId, s.conversationId, 'in_progress', s.userId);
      if (s.template) {
        const message = await this.sendTemplate(s.tenantId, s.userId, s.conversationId, s.contactId, s.template as unknown as TemplateChoice, `scheduled-${s.id}`);
        await this.prisma.scheduledMessage.update({ where: { id }, data: { status: 'sent', sentAt: new Date(), messageId: message.id, error: null } });
        this.gateway.emitScheduledMessages(s.tenantId, s.conversationId);
        return;
      }
      const media = s.mediaKey && s.mediaType ? (s.mediaType as ScheduledMediaType) : null;
      const message = await this.conversations.send(s.tenantId, { id: s.userId, role: 'agent' }, s.conversationId, {
        type: media ?? 'text',
        text: s.content || undefined,
        ...(media && { mediaKey: s.mediaKey!, media: { url: s.mediaKey!, mimeType: s.mediaMime ?? undefined, fileName: s.mediaName ?? undefined } }),
        // job repetido (worker reiniciou no meio) não manda duas vezes
        idempotencyKey: `scheduled-${s.id}`,
        // sai sozinha no horário, sem ninguém digitando: "digitando…" simulado pelo tamanho do texto
        simulateTypingChars: (s.content ?? '').length,
      });
      await this.prisma.scheduledMessage.update({ where: { id }, data: { status: 'sent', sentAt: new Date(), messageId: message.id, error: null } });
    } catch (err) {
      this.logger.warn(`agendada ${id} não saiu: ${err instanceof Error ? err.message : String(err)}`);
      // regra de envio (HttpException) já vem em português para quem atende; erro técnico não
      const error = err instanceof HttpException ? err.message : 'Erro inesperado no envio. Envie a mensagem manualmente.';
      await this.prisma.scheduledMessage.update({ where: { id }, data: { status: 'failed', error: error.slice(0, 500) } });
      // nota interna: quem abrir a conversa vê o motivo no histórico, não só na faixa
      const quando = await this.formatWhen(s.tenantId, s.scheduledFor);
      await this.notes.systemNote(s.conversationId, `⏰ A mensagem agendada para ${quando} não foi enviada: ${error}`).catch(() => undefined);
    }
    this.gateway.emitScheduledMessages(s.tenantId, s.conversationId);
  }

  /** Confere o template no número de envio e devolve a prévia (corpo com os valores) para a lista. */
  private async templatePreview(number: { id: string; provider: string }, choice: TemplateChoice) {
    if (number.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta). Neste número, agende uma mensagem de texto.');
    const definition = await this.numbers.template(number.id, choice.name, choice.language);
    return { preview: `📋 ${clip(renderTemplatePreview(definition, choice.header ?? {}, choice.body ?? {}), 4000)}` };
  }

  /**
   * Envia o template agendado como se quem agendou apertasse "Enviar template" no composer: conferido
   * na Meta no número de envio da conversa NA HORA (a troca de número muda os templates), variáveis
   * do contato preenchidas agora, mesmo `send` (quota de templates, posse, ledger).
   */
  private async sendTemplate(tenantId: string, userId: string, conversationId: string, contactId: string, choice: TemplateChoice, idempotencyKey: string) {
    const canal = await this.conversations.channelNumberOf(tenantId, conversationId);
    if (canal.provider !== 'meta') throw new BadRequestException('A conversa passou a enviar por um número QR Code: template só existe na API oficial. Envie uma mensagem de texto.');
    const definition = await this.numbers.template(canal.id, choice.name, choice.language);
    const autor = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const { systemMedia: _m, ...msg } = await this.conversations.templateMessage(tenantId, contactId, definition, choice, { agentName: autor?.name });
    return this.conversations.send(tenantId, { id: userId, role: 'agent' }, conversationId, { ...msg, idempotencyKey });
  }
}
