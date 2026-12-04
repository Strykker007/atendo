import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Conversation } from '@prisma/client';
import { type ContentItem } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { InterpolationService } from '../../common/interpolation/interpolation.service';
import { interpolate, type InterpolateCtx } from '../../common/interpolation/answer';
import { TenantSettingsService } from '../tenants/tenant-settings.service';
import type { ScheduleNow } from '../tenants/schedule-clock';
import { mergedItem, quickTextRun } from './content-merge';
import { warmupPhase } from '../whatsapp/number-warmup';
import { FlowOutputService } from './flow-output.service';
import { QUEUE_FLOWS, contentDelaySec, type AutoContentJob, type FlowJob } from './flow-jobs';

/**
 * Mensagens automáticas (boas-vindas e resposta da faixa de horário): não são fluxo — saem sem
 * FlowRun e até com o robô pausado. Também o conteúdo automático em sequência (com atraso) e o
 * "digitando" do número em aquecimento. Saiu do FlowEngineService (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class AutoReplyService {
  private readonly log = new Logger(AutoReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantSettings: TenantSettingsService,
    private readonly interpolation: InterpolationService,
    @InjectQueue(QUEUE_FLOWS) private readonly queue: Queue<FlowJob>,
    private readonly output: FlowOutputService,
  ) {}

  /**
   * Resposta da faixa de horário (mensagem ou fluxo), **uma vez por conversa a cada período** da
   * faixa: a conversa guarda a chave do período (`scheduleNoticeKey`) e o update condicional
   * garante uma só mesmo com duas mensagens chegando juntas. Devolve o que foi feito.
   */
  async claimBandNotice(conversation: Conversation, now: ScheduleNow): Promise<{ kind: 'flow'; flowId: string } | { kind: 'message'; items: ContentItem[] } | null> {
    const band = now.band;
    if (band.behavior === 'normal') return null;
    let flowId: string | null = null;
    if (band.reply === 'flow') {
      const flow = band.flowId ? await this.prisma.flow.findFirst({ where: { id: band.flowId, tenantId: conversation.tenantId, isActive: true }, select: { id: true } }) : null;
      if (!flow) {
        this.log.warn(`Fluxo da faixa "${band.name}" (tenant ${conversation.tenantId}) não existe ou está inativo`);
        return null;
      }
      flowId = flow.id;
    } else if (!band.items.length) return null;
    const claimed = await this.prisma.conversation.updateMany({
      where: { id: conversation.id, OR: [{ scheduleNoticeKey: null }, { scheduleNoticeKey: { not: now.periodKey } }] },
      data: { scheduleNoticeKey: now.periodKey },
    });
    if (!claimed.count) return null;
    return flowId ? { kind: 'flow', flowId } : { kind: 'message', items: band.items };
  }

  /**
   * Mensagens automáticas (boas-vindas, resposta da faixa) fora de um fluxo: textos já
   * interpolados, enviados em ordem; intervalo entre mensagens vira job `auto-content`.
   * Não cria FlowRun — não aparece em execuções de fluxo.
   */
  async deliverAuto(conversationId: string, items: ContentItem[], waited = false) {
    const juntar = await this.warming(conversationId);
    for (let i = 0; i < items.length; i++) {
      const gap = i > 0 || waited ? contentDelaySec(items[i]) : 0;
      if (gap > 0 && !(waited && i === 0)) {
        await this.queue.add('auto-content', { conversationId, items: items.slice(i), waited: true }, { delay: gap * 1000, removeOnComplete: true });
        return;
      }
      const n = juntar ? quickTextRun(items, i) : 1;
      await this.output.sendItem(conversationId, mergedItem(items, i, n), null, gap * 1000).catch((err) => {
        this.log.warn(`Mensagem automática não enviada: ${err instanceof Error ? err.message : err}`);
      });
      i += n - 1;
    }
  }

  /** O número da conversa está em aquecimento (QR recém-lido)? Aí textos seguidos saem juntos (content-merge.ts). */
  async warming(conversationId: string) {
    const c = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { number: { select: { provider: true, sessionStartedAt: true } } } });
    return !!c && !!warmupPhase(c.number);
  }

  /** Job do intervalo entre mensagens automáticas. */
  autoContent(job: AutoContentJob) {
    return this.deliverAuto(job.conversationId, job.items, job.waited);
  }

  nextWelcome(tenantId: string, numberId: string) {
    return this.tenantSettings.nextWelcome(tenantId, numberId);
  }

  /** Contexto das variáveis das respostas automáticas (boas-vindas/faixa). */
  async autoReplyCtx(conversation: Conversation, vars: Record<string, string>) {
    return this.interpolation.context(conversation.tenantId, await this.contactOf(conversation), vars, { numberId: conversation.numberId });
  }

  contactOf(conversation: Conversation) {
    return this.prisma.contact.findUniqueOrThrow({ where: { id: conversation.contactId } });
  }
}

/**
 * Boas-vindas + resposta da faixa de uma mensagem recebida, numa sequência só: a resposta da
 * faixa entra depois das boas-vindas com pelo menos 1 s de intervalo (ordem de chegada).
 * Variáveis: `{{contact.*}}`, `{{empresa}}`, `{{saudacao}}`, `{{faixa}}`, `{{proxima_abertura}}`.
 */
export class AutoReply {
  private items: ContentItem[] = [];
  private ctx?: InterpolateCtx;
  constructor(
    private readonly engine: AutoReplyService,
    private readonly conv: Conversation,
    private readonly now: ScheduleNow,
    /** fluxo da faixa: quem inicia é o motor (o automático não conhece FlowRun) */
    private readonly startFlow: (flowId: string, conversationId: string) => unknown,
  ) {}

  private async push(items: ContentItem[]) {
    this.ctx ??= await this.engine.autoReplyCtx(this.conv, { faixa: this.now.band.name, proxima_abertura: this.now.nextOpenLabel });
    const ctx = this.ctx;
    items.forEach((it, i) => {
      const delay = i === 0 && this.items.length ? Math.max(1, Number(it.delay) || 0) : it.delay;
      this.items.push({ ...it, text: it.text ? interpolate(it.text, ctx) : it.text, delay });
    });
  }

  async welcome() {
    const w = await this.engine.nextWelcome(this.conv.tenantId, this.conv.numberId);
    if (w) await this.push(w.items);
  }

  /** Resposta da faixa, se ainda não saiu neste período. Fluxo: envia o que estiver pendente e inicia o fluxo. */
  async band(): Promise<'flow' | 'message' | null> {
    const r = await this.engine.claimBandNotice(this.conv, this.now);
    if (!r) return null;
    if (r.kind === 'message') {
      await this.push(r.items);
      return 'message';
    }
    await this.flush();
    try {
      await this.startFlow(r.flowId, this.conv.id);
      return 'flow';
    } catch {
      return null;
    }
  }

  async flush() {
    if (!this.items.length) return;
    const items = this.items;
    this.items = [];
    await this.engine.deliverAuto(this.conv.id, items);
  }
}
