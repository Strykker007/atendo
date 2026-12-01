import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { DELETED_MESSAGE_LABEL, MESSAGE_EDIT_WINDOW_MS, MESSAGE_REVOKE_WINDOW_MS, OWN_MESSAGE_DELETE_WINDOW_MS, messagePreview } from '@atendo/shared';
import type { DeletedMessageOriginal, MessageContent, MessageReaction } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import type { MessageDirection } from '@prisma/client';
import { ConversationsGateway } from './conversations.gateway';
import { QUEUE_OUTBOUND, type OutboundJob } from '../whatsapp/queues';
import { promoteNext } from '../whatsapp/send-queue';
import { numberFilter } from '../auth/number-scope';
import { departmentWhere } from '../auth/department-scope';
import { clip } from '../../common/clip';
import { dedupeStickers } from './sticker';
import { MESSAGE_INCLUDE, MessagePresenter } from './message-presenter';
import { may, type Viewer } from './conversation-viewer';
import { ConversationsService, META_WINDOW_MS } from './conversations.service';
import { recordConversationEvent } from './conversation-events';

const CANCELED_SEND = 'Envio cancelado: a mensagem foi apagada antes de sair.';

export const DELETE_NOTICE = {
  inbound: 'Mensagem recebida não sai do celular do contato: foi apagada só no painel.',
  expired: 'Passou o prazo do WhatsApp para apagar para todos (cerca de 2 dias): a mensagem foi apagada só no painel e continua no celular do contato.',
  offline: 'O número está desconectado: a mensagem foi apagada só no painel e continua no celular do contato.',
  unsupported: 'A API oficial da Meta não permite apagar mensagens enviadas: a mensagem foi apagada só no painel e continua no celular do contato.',
  refused: (motivo: string) => `O WhatsApp recusou apagar para todos (${motivo}): a mensagem foi apagada só no painel e continua no celular do contato.`,
  alreadySent: 'A mensagem saiu antes do cancelamento: ela chegou ao contato e foi apagada só no painel.',
} as const;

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

/** quantas figurinhas o seletor mostra */
const STICKERS_RECENT_MAX = 60;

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

/** Nome do arquivo baixado quando a mensagem não trouxe um: "video.mp4", "documento.txt". */
export function nomePadrao(type: string, key: string): string {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(key)?.[1];
  const base = ({ image: 'imagem', audio: 'audio', video: 'video', sticker: 'figurinha' } as Record<string, string>)[type] ?? 'documento';
  return ext ? `${base}.${ext}` : base;
}

/**
 * Ações sobre mensagens já gravadas: reagir, apagar, editar, link de mídia, original apagada,
 * limpar histórico, excluir conversa e figurinhas recentes. Saiu do ConversationsService
 * (docs/plano-arquitetura.md, Fase 2). Sem mudança de comportamento.
 */
@Injectable()
export class MessageActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUE_OUTBOUND) private readonly outbound: Queue<OutboundJob>,
    private readonly presenter: MessagePresenter,
    private readonly conversations: ConversationsService,
  ) {}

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
    const conv = await this.conversations.comCanal(m.conversation, m.numberId ?? m.conversation.numberId);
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
    const presented = this.presenter.present(updated);
    this.gateway.emitMessage(tenantId, presented);
    return presented;
  }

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
      await recordConversationEvent(tx, { tenantId, conversationId: plan.conversationId, type: 'message_deleted', actorId: actor.id, reason: motivoDaExclusao(m, cancelled) });
      return cancelled;
    });
    // a da frente da fila saiu: chama a próxima da conversa
    if (cancelled) await promoteNext(this.prisma, this.outbound, plan.conversationId).catch(() => undefined);
    const message = await this.prisma.message.findUniqueOrThrow({ where: { id: plan.messageId }, include: MESSAGE_INCLUDE });
    const presented = this.presenter.present(message);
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
    await recordConversationEvent(this.prisma, { tenantId, conversationId: plan.conversationId, type: 'message_edited', actorId: actor.id, reason: `Mensagem ${plan.origem}. Antes: "${plan.before.slice(0, 300)}${plan.before.length > 300 ? '…' : ''}"` });
    const message = await this.prisma.message.findUniqueOrThrow({ where: { id: plan.messageId }, include: MESSAGE_INCLUDE });
    // era a última da conversa: a prévia da lista mostra o texto novo
    const ultima = await this.prisma.message.findFirst({ where: { conversationId: plan.conversationId, internal: false, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { queueSeq: 'desc' }], select: { id: true } });
    if (ultima?.id === message.id) {
      const conv = await this.prisma.conversation.update({ where: { id: plan.conversationId }, data: { lastMessagePreview: clip(messagePreview({ type: message.type, text: novo }), 120) } });
      this.gateway.emitConversation(tenantId, conv);
    }
    const presented = this.presenter.present(message);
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
      await recordConversationEvent(tx, { tenantId, conversationId, type: 'history_cleared', actorId: actor.id, reason });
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
}
