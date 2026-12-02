import { saveFlowContactField, saveHttpContactMappings } from './contact-field';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Conversation, FlowRun, Message, WhatsAppNumber } from '@prisma/client';
import { CONTENT_MAX_DELAY_SEC, DEPARTMENT_NONE, MAX_FLOW_HOPS, START_MAX_DELAY_SEC, RETRIES_EXHAUSTED_HANDLE, REPLY_TIMEOUT_HANDLE, WEBHOOK_DEFAULT_TIMEOUT_SEC, WEBHOOK_ERROR_HANDLE, WEBHOOK_MAX_TIMEOUT_SEC, normalizeCondition, normalizeContent, parseMoneyText, tagScopeOf, waitDurationMs, type ContentItem, type FlowDefinition, type FlowNode, type FlowTrigger } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { InterpolationService } from '../../common/interpolation/interpolation.service';
import { ConversationsService } from '../conversations/conversations.service';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { botPaused } from '../conversations/bot-pause';
import { conflictMap } from '../tags/conflicts';
import { SchedulingService } from '../scheduling/scheduling.service';
import { Inject, forwardRef } from '@nestjs/common';
import { choose, interpolate, jsonEscape, validAnswer, type InterpolateCtx } from './answer';
import { runHttpRequest } from './http-request';
import { pickBranch, type RuleEnv } from './conditions';
import { applyAssignments } from './variables';
import { afterAiAnswer } from './ai-turns';
import { onScheduleMiss } from './schedule-misses';
import { AiService } from '../ai/ai.service';
import { AiAgentsService } from '../ai/ai-agents';
import { describeAction } from '../ai/agent-prompt';
import { AiBusyError } from '../ai/ai-busy';
import { randomUUID } from 'node:crypto';
import { SurveyRunnerService } from '../satisfaction/survey-runner.service';
import { TicketsService } from '../tickets/tickets.service';
import { TenantSettingsService } from '../tenants/tenant-settings.service';
import { isOpenAt } from '../tenants/business-hours';
import { SchedulesService } from '../tenants/schedules.service';
import type { ScheduleNow } from '../tenants/schedule-clock';
import { planInbound } from './hours-gate';
import { callWebhook } from './webhook';
import { DISTRIBUTION_REASON, leastBusy, nextInRotation, pickWeighted } from './distribution';
import { pickDefaultFlow, type InboundSituation } from './default-flows';
import { planejarRetomada } from './flow-pause';
import { mergedItem, quickTextRun } from './content-merge';
import { warmupPhase } from '../whatsapp/number-warmup';
import { NumbersService } from '../whatsapp/numbers.service';

export const QUEUE_FLOWS = 'flows';
/** `until` (ISO, opcional): só vale se o run ainda espera com esse `waitUntil` — o job reagendado ao continuar uma pausa não pode adiantar outra espera. */
export interface FlowResumeJob { runId: string; until?: string }
/** Fim automático da pausa do robô. `pausedAt` (ISO) identifica a pausa: pausar de novo invalida o job antigo. */
export interface BotUnpauseJob { conversationId: string; tenantId: string; pausedAt: string }
/**
 * Tempo limite de resposta (Salvar/Menu). `until` (ISO) identifica a espera: só vale se o run
 * ainda está esperando no mesmo nó com o mesmo `waitUntil` — resposta, nova tentativa ou parada
 * no meio tornam o job antigo inofensivo.
 */
export interface ReplyTimeoutJob { runId: string; nodeId: string; until: string }
/** Intervalo entre mensagens automáticas (boas-vindas, faixa de horário): o resto da sequência, já interpolado. */
/** `waited`: o atraso do 1º item já foi esperado (vira só piso desde a entrega anterior). */
export interface AutoContentJob { conversationId: string; items: ContentItem[]; waited?: boolean }
/**
 * Nova tentativa do bloco Agente quando a IA está no limite do plano grátis (docs/15-ia.md#gemini-e-o-plano-grátis).
 * `token` = `vars._aiRetry`: só vale se o run ainda espera no mesmo nó e ninguém rodou o agente nesse meio-tempo.
 */
export interface AiRetryJob { runId: string; nodeId: string; token: string }
export type FlowJob = FlowResumeJob | BotUnpauseJob | ReplyTimeoutJob | AutoContentJob | AiRetryJob;

const AI_RETRY_VAR = '_aiRetry';
const AI_RETRY_N_VAR = '_aiRetryN';
/** tentativas seguidas antes de entregar para a equipe */
const AI_RETRY_MAX = 5;
/** espera máxima por tentativa: mais que isso (ex.: cota do dia) entrega para a equipe */
const AI_RETRY_MAX_WAIT_MS = 5 * 60_000;

/** Atraso antes de um item do Conteúdo, em segundos (0 a CONTENT_MAX_DELAY_SEC). */
const contentDelaySec = (it: ContentItem) => Math.min(CONTENT_MAX_DELAY_SEC, Math.max(0, Number(it.delay) || 0));

const CLOSED_REASON = 'conversa encerrada';
type JobConv = { botPausedAt: Date | null; botPausedUntil: Date | null; status: string };
/**
 * Checagem de todo job do motor (Atraso, intervalo do Conteúdo, tempo limite) antes de agir:
 * conversa encerrada encerra o run. Pausada não: o run fica congelado (`paused`) e, ao
 * continuar, `thawRun` reagenda o que venceu durante a pausa.
 */
const jobBlocked = (conv: JobConv) => (conv.status === 'closed' ? CLOSED_REASON : null);
const JOB_CONV = { select: { botPausedAt: true, botPausedUntil: true, status: true } } as const;
const MAX_STEPS = 50; // proteção contra loop infinito num mesmo avanço

/** Variáveis internas do motor (`_aiTurns`, `_sched`, `_content`) não seguem para o fluxo conectado. */
const HOPS_VAR = '_flowHops';
/** Conteúdo pausado no intervalo entre mensagens: `<id do nó>:<índice da próxima>`. */
const CONTENT_VAR = '_content';
const contentCursor = (vars: Record<string, string>, nodeId: string) => {
  const [id, idx] = (vars[CONTENT_VAR] ?? '').split(':');
  return id === nodeId && /^\d+$/.test(idx ?? '') ? Number(idx) : undefined;
};

/** Memoiza uma busca assíncrona: várias regras pedindo a mesma coisa = uma consulta. */
const once = <T>(fn: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= fn());
};

/**
 * Motor de fluxos. Um FlowRun anda pelo grafo até encontrar um nó que espera
 * (pergunta/menu → resposta do contato; aguardar → tempo) ou termina (fim/handoff).
 * Cada mensagem recebida numa conversa com run ativo chama `onInbound`.
 */
@Injectable()
export class FlowEngineService {
  private readonly log = new Logger(FlowEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly gateway: ConversationsGateway,
    @Inject(forwardRef(() => SchedulingService)) private readonly scheduling: SchedulingService,
    private readonly ai: AiService,
    private readonly aiAgents: AiAgentsService,
    private readonly tenantSettings: TenantSettingsService,
    private readonly schedules: SchedulesService,
    private readonly interpolation: InterpolationService,
    @InjectQueue(QUEUE_FLOWS) private readonly queue: Queue<FlowJob>,
    @Inject(forwardRef(() => SurveyRunnerService)) private readonly surveys: SurveyRunnerService,
    @Inject(forwardRef(() => TicketsService)) private readonly tickets: TicketsService,
    @Inject(forwardRef(() => NumbersService)) private readonly numbers: NumbersService,
  ) {}

  /**
   * Pesquisa de satisfação no encerramento pelo fluxo (docs/pesquisa-de-satisfacao.md). Mesmo envio
   * do encerramento pelo painel: a conversa continua encerrada e a resposta não reabre. Não
   * enviou (fora do plano, pesquisa desativada, sem padrão, contato frio) = aviso à equipe, e o
   * fluxo segue — a conversa já está encerrada.
   */
  private async surveyAfterClose(run: FlowRun & { flow: { name: string } }, surveyId: string, agentId: string | null) {
    try {
      const survey = await this.surveys.resolve(run.tenantId, surveyId === 'default' ? undefined : surveyId);
      if (!survey) {
        await this.warnTeam(run, 'Encerrar conversa: a pesquisa de satisfação não saiu — não há pesquisa padrão ativa (ou o plano não inclui pesquisas).');
        return;
      }
      const r = await this.surveys.sendOnClose(run.tenantId, run.conversationId, survey, agentId);
      const final = r ? await this.prisma.surveyResponse.findUnique({ where: { id: r.id }, select: { status: true, error: true } }) : null;
      if (final?.status === 'failed') await this.warnTeam(run, `Encerrar conversa: a pesquisa de satisfação não foi enviada${final.error ? ` (${final.error.slice(0, 160)})` : ''}.`);
    } catch (err) {
      await this.warnTeam(run, `Encerrar conversa: a pesquisa de satisfação não saiu (${err instanceof Error ? err.message : err}).`);
    }
  }

  // ---------- entrada ----------

  /**
   * Dispara um fluxo numa conversa (manual ou por gatilho). Substitui run ativo, se houver.
   * `vars`: variáveis iniciais (bloco "Conectar com outro fluxo" leva as do fluxo de origem).
   */
  async start(flowId: string, conversationId: string, startedById?: string, opts?: { vars?: Record<string, string> }) {
    const flow = await this.prisma.flow.findUnique({ where: { id: flowId } });
    if (!flow || !flow.isActive) throw new BadRequestException('Fluxo inexistente ou inativo');
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.tenantId !== flow.tenantId) throw new BadRequestException('Conversa não encontrada');
    if (botPaused(conv)) throw new BadRequestException('Os fluxos estão pausados nesta conversa. Retome para iniciar um fluxo.');
    const def = flow.definition as unknown as FlowDefinition;
    const startNode = def.nodes.find((n) => n.type === 'start');
    if (!startNode) throw new BadRequestException('Fluxo sem nó de início');
    // disparado por uma pessoa: o que faria o 1º envio falhar (contato frio, encerrada,
    // desconectado) vira erro na tela agora, em vez de um run que "não faz nada"
    if (startedById) await this.conversations.assertFlowCanStart(conversationId);

    await this.stop(conversationId, 'substituído por outro fluxo');
    const run = await this.prisma.flowRun.create({
      data: { tenantId: flow.tenantId, flowId: flow.id, conversationId, currentNodeId: startNode.id, startedById, vars: opts?.vars ?? {} },
    });
    await this.markConversation(conversationId, run.id);
    /**
     * Disparado por uma pessoa, o fluxo tira a conversa da fila.
     *
     * Antes o atendente mandava o fluxo rodar e a conversa continuava em "aguardando", como se
     * ninguém tivesse mexido: outro atendente pegava a mesma pessoa e os dois falavam junto
     * com o robô. Quem apertou o botão assumiu o atendimento — o robô está respondendo no
     * lugar dele, não no lugar de ninguém.
     */
    if (startedById && conv.status === 'waiting') {
      await this.conversations.setStatus(conv.tenantId, conversationId, 'in_progress', startedById);
    }
    await this.advance(run.id);
    if (startedById) {
      // disparo manual: se o fluxo já parou com erro no começo, a tela tem de dizer — antes
      // aparecia "Fluxo disparado" e nada chegava ao contato
      const after = await this.prisma.flowRun.findUnique({ where: { id: run.id }, select: { status: true, error: true } });
      if (after?.status === 'failed') throw new BadRequestException({ code: 'flow_failed', message: `O fluxo não foi enviado: ${after.error ?? 'erro ao executar o primeiro passo.'}` });
    }
    return run;
  }

  /**
   * Fluxo escolhido no encerramento (pesquisa de satisfação, pós-venda). A conversa acabou
   * de ser fechada, então reabre em "encerrado→aguardando" só se o fluxo realmente falar —
   * `sendAsSystem` recusa conversa fechada, e travar o encerramento por causa disso seria pior.
   */
  async startOnClose(tenantId: string, conversationId: string, flowId: string) {
    const flow = await this.prisma.flow.findFirst({ where: { id: flowId, tenantId, isActive: true } });
    if (!flow) {
      this.log.warn(`Fluxo de encerramento ${flowId} não existe ou está inativo`);
      return null;
    }
    await this.prisma.conversation.update({ where: { id: conversationId }, data: { status: 'waiting' } });
    return this.start(flow.id, conversationId);
  }

  /** Para o fluxo ativo da conversa (botão "Parar" ou handoff). */
  async stop(conversationId: string, reason = 'parado pelo atendente') {
    // pausado também conta: cancelar um fluxo congelado é encerrá-lo de vez
    const active = await this.prisma.flowRun.findFirst({ where: { conversationId, status: { in: ['running', 'waiting', 'paused'] } } });
    if (!active) return null;
    await this.prisma.flowRun.update({ where: { id: active.id }, data: { status: 'stopped', endedAt: new Date(), error: reason, pausedFrom: null } });
    await this.markConversation(conversationId, null);
    return active;
  }

  /**
   * Pausa o robô SÓ nesta conversa: o run em andamento **congela** onde está (`paused`) — ao
   * continuar, segue do mesmo ponto — e nenhuma automação responde aqui. Agenda o fim
   * automático; `minutes` nulo = até continuar manualmente.
   */
  async pauseBot(tenantId: string, conversationId: string, by: { id: string }, minutes: number | null) {
    const conv = await this.conversations.setBotPause(tenantId, conversationId, by, minutes);
    await this.freezeRun(conversationId);
    if (conv.botPausedUntil && conv.botPausedAt) {
      await this.queue.add('unpause', { conversationId, tenantId, pausedAt: conv.botPausedAt.toISOString() }, {
        delay: Math.max(0, conv.botPausedUntil.getTime() - Date.now()),
        jobId: `unpause-${conversationId}-${conv.botPausedAt.getTime()}`,
        removeOnComplete: true,
      });
    }
    return conv;
  }

  /** Continuar pelo botão: libera a automação e o fluxo pausado segue de onde parou. */
  async resumeBot(tenantId: string, conversationId: string, by: { id: string }) {
    const conv = await this.conversations.clearBotPause(tenantId, conversationId, by);
    if (conv && !botPaused(conv)) await this.thawRun(conversationId);
    return conv;
  }

  /** Cancelar pelo menu: encerra o fluxo (pausado ou não) e libera a automação da conversa. */
  async cancelFlow(tenantId: string, conversationId: string, by: { id: string }) {
    const run = await this.stop(conversationId, 'cancelado pelo atendente');
    await this.conversations.clearBotPause(tenantId, conversationId, by);
    return { stopped: !!run };
  }

  /** Job do fim automático da pausa. Pausa nova depois desta (outro `pausedAt`) continua valendo. */
  async autoResumeBot(job: BotUnpauseJob) {
    const conv = await this.conversations.clearBotPause(job.tenantId, job.conversationId, null, new Date(job.pausedAt));
    if (conv && !botPaused(conv)) await this.thawRun(job.conversationId);
  }

  /** Congela o run ativo: guarda o status em `pausedFrom` para voltar exatamente a ele. */
  private async freezeRun(conversationId: string) {
    const active = await this.prisma.flowRun.findFirst({ where: { conversationId, status: { in: ['running', 'waiting'] } } });
    if (!active) return;
    await this.prisma.flowRun.updateMany({ where: { id: active.id, status: active.status }, data: { status: 'paused', pausedFrom: active.status } });
  }

  /**
   * Descongela o run pausado. Estava rodando: segue avançando. Estava esperando: volta a
   * esperar — e, se a espera tinha prazo (Aguardar, intervalo do Conteúdo, tempo limite de
   * resposta), reagenda o job, porque o original pode ter vencido durante a pausa e sido ignorado.
   */
  private async thawRun(conversationId: string) {
    const run = await this.prisma.flowRun.findFirst({ where: { conversationId, status: 'paused' } });
    if (!run) return;
    let porTempo = false;
    if (run.waitUntil && run.currentNodeId) {
      const { def } = await this.load(run.id);
      porTempo = ['wait', 'start'].includes(def.nodes.find((n) => n.id === run.currentNodeId)?.type ?? '') || contentCursor(run.vars as Record<string, string>, run.currentNodeId) !== undefined;
    }
    const plano = planejarRetomada(run, porTempo);
    const ok = await this.prisma.flowRun.updateMany({ where: { id: run.id, status: 'paused' }, data: { status: plano.status, pausedFrom: null } });
    if (!ok.count) return;
    if (plano.status === 'running') return this.advance(run.id);
    if (!plano.job || !run.waitUntil || !run.currentNodeId) return;
    const until = run.waitUntil.toISOString();
    const jobId = `${plano.job === 'resume' ? 'resume' : 'timeout'}-${run.id}-${run.currentNodeId}-thaw-${Date.now()}`;
    if (plano.job === 'resume') await this.queue.add('resume', { runId: run.id, until }, { delay: plano.delayMs, jobId, removeOnComplete: true });
    else await this.queue.add('reply-timeout', { runId: run.id, nodeId: run.currentNodeId, until }, { delay: plano.delayMs, jobId, removeOnComplete: true });
  }

  /**
   * Contato isento (docs/contatos-isentos.md): não inicia fluxo, não manda boas-vindas nem
   * resposta de horário. Mas um fluxo que o atendente disparou à mão nesta conversa e está
   * esperando resposta recebe a mensagem — senão ele trava na pergunta para sempre.
   */
  async onExemptInbound(conversation: Conversation, message: Message) {
    if (botPaused(conversation)) return;
    const active = await this.prisma.flowRun.findFirst({ where: { conversationId: conversation.id, status: 'waiting' } });
    if (active) await this.deliverAnswer(active, message);
  }

  /**
   * Chamado pelo InboundProcessor para toda mensagem recebida (docs/horarios.md → Comportamento).
   * 1) Faixa de horário atual do quadro do número decide: boas-vindas, resposta da faixa (uma vez
   *    por período), seguir ou parar. 2) Atendimento normal: run ativo esperando → entrega a
   *    resposta; senão gatilhos (nova conversa / palavra-chave) e fluxos padrão.
   */
  async onInbound(number: WhatsAppNumber, conversation: Conversation, message: Message, isNewConversation: boolean, situation?: InboundSituation) {
    const paused = botPaused(conversation);
    // pausa vencida e o job do fim ainda não rodou (fila atrasada): encerra aqui e segue normal
    if (!paused && conversation.botPausedAt) {
      await this.conversations.clearBotPause(conversation.tenantId, conversation.id, null, conversation.botPausedAt);
      await this.thawRun(conversation.id);
    }
    const [now, active] = await Promise.all([
      this.schedules.now(number.tenantId, number.id),
      this.prisma.flowRun.findFirst({ where: { conversationId: conversation.id, status: { in: ['running', 'waiting'] } } }),
    ]);
    const plan = planInbound({
      behavior: now.band.behavior,
      reply: now.band.reply,
      paused,
      newAttendance: isNewConversation || !!situation?.isNewContact || !!situation?.returningAfterClosed,
      activeRun: !!active,
      hoursSinceLastMessage: situation?.hoursSinceLastMessage,
    });

    const auto = new AutoReply(this, conversation, now);
    if (plan.welcome) await auto.welcome();
    if (plan.notifyFirst && (await auto.band()) === 'flow') return; // o fluxo da faixa assumiu
    await auto.flush();
    if (!plan.proceed) return;
    const handled = await this.normalEntry(number, conversation, message, isNewConversation, active, situation);
    if (!handled && plan.notifyIfUnhandled) {
      await auto.band();
      await auto.flush();
    }
  }

  /** Atendimento normal. Devolve se algum fluxo recebeu/assumiu a mensagem. */
  private async normalEntry(number: WhatsAppNumber, conversation: Conversation, message: Message, isNewConversation: boolean, active: FlowRun | null, situation?: InboundSituation): Promise<boolean> {
    if (active) {
      if (active.status === 'waiting') await this.deliverAnswer(active, message);
      return true;
    }
    const flows = await this.prisma.flow.findMany({ where: { tenantId: number.tenantId, isActive: true } });
    const text = (message.text ?? '').toLowerCase();
    for (const f of flows) {
      const t = f.trigger as unknown as FlowTrigger;
      const numberOk = !t.numberIds?.length || t.numberIds.includes(number.id);
      if (!numberOk) continue;
      if (t.type === 'new_conversation' && isNewConversation) return !!(await this.start(f.id, conversation.id));
      if (t.type === 'keyword' && t.keywords?.some((k) => text.includes(k.toLowerCase()))) return !!(await this.start(f.id, conversation.id));
    }

    // nenhum gatilho próprio casou: cai nos fluxos padrão do cliente
    if (!situation) return false;
    const settings = await this.tenantSettings.get(number.tenantId);
    const chosen = pickDefaultFlow(situation, settings);
    if (!chosen) return false;
    const flow = flows.find((f) => f.id === chosen.flowId);
    // fluxo apagado ou desativado: não trava a conversa, só registra
    if (!flow) {
      this.log.warn(`Fluxo padrão (${chosen.kind}) do tenant ${number.tenantId} não existe ou está inativo`);
      return false;
    }
    return !!(await this.start(flow.id, conversation.id));
  }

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
      await this.sendItem(conversationId, mergedItem(items, i, n), null, gap * 1000).catch((err) => {
        this.log.warn(`Mensagem automática não enviada: ${err instanceof Error ? err.message : err}`);
      });
      i += n - 1;
    }
  }

  /** O número da conversa está em aquecimento (QR recém-lido)? Aí textos seguidos saem juntos (content-merge.ts). */
  private async warming(conversationId: string) {
    const c = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { number: { select: { provider: true, sessionStartedAt: true } } } });
    return !!c && !!warmupPhase(c.number);
  }

  /** Job do intervalo entre mensagens automáticas. */
  autoContent(job: AutoContentJob) {
    return this.deliverAuto(job.conversationId, job.items, job.waited);
  }

  /** Inicia o fluxo da faixa (chamado por `AutoReply`). */
  startBandFlow(flowId: string, conversationId: string) {
    return this.start(flowId, conversationId);
  }

  nextWelcome(tenantId: string) {
    return this.tenantSettings.nextWelcome(tenantId);
  }

  /** Contexto das variáveis das respostas automáticas (boas-vindas/faixa). */
  async autoReplyCtx(conversation: Conversation, vars: Record<string, string>) {
    return this.interpolation.context(conversation.tenantId, await this.contactOf(conversation), vars);
  }

  contactOf(conversation: Conversation) {
    return this.prisma.contact.findUniqueOrThrow({ where: { id: conversation.contactId } });
  }

  /** Job de "Aguardar" (ou do intervalo entre mensagens do Conteúdo) venceu. */
  async resume(runId: string, until?: string) {
    const run = await this.prisma.flowRun.findUnique({ where: { id: runId }, include: { conversation: JOB_CONV } });
    if (!run || run.status !== 'waiting') return;
    if (until && run.waitUntil?.toISOString() !== until) return; // espera diferente: job velho
    // pausado (inclusive pausa em andamento): deixa quieto; continuar reagenda
    if (botPaused(run.conversation)) return;
    const blocked = jobBlocked(run.conversation);
    if (blocked) return this.finish(runId, 'stopped', blocked);
    await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'running', waitUntil: null } });
    // Conteúdo no meio da sequência: continua no mesmo nó, da mensagem em que parou
    if (run.currentNodeId && contentCursor(run.vars as Record<string, string>, run.currentNodeId) !== undefined) return this.advance(runId);
    await this.next(runId, undefined);
  }

  /**
   * Tempo limite do Salvar/Menu venceu sem resposta. Disputa com a resposta do contato chegando
   * na mesma hora: quem virar o run de `waiting` para `running` primeiro (update condicional)
   * ganha; o outro não faz nada.
   */
  async replyTimeout(job: ReplyTimeoutJob) {
    const run = await this.prisma.flowRun.findUnique({ where: { id: job.runId }, include: { conversation: JOB_CONV } });
    if (!run || run.status !== 'waiting' || run.currentNodeId !== job.nodeId || run.waitUntil?.toISOString() !== job.until) return;
    if (botPaused(run.conversation)) return; // continuar reagenda
    const blocked = jobBlocked(run.conversation);
    if (blocked) return this.finish(run.id, 'stopped', blocked);
    const claimed = await this.prisma.flowRun.updateMany({ where: { id: run.id, status: 'waiting', currentNodeId: job.nodeId, waitUntil: new Date(job.until) }, data: { status: 'running', waitUntil: null, retries: 0 } });
    if (!claimed.count) return;
    const { def } = await this.load(run.id);
    // sem a saída "Não respondeu" ligada, o fluxo termina (não cai na saída de resposta)
    if (!def.edges.some((e) => e.source === job.nodeId && e.sourceHandle === REPLY_TIMEOUT_HANDLE)) return this.finish(run.id, 'done', 'contato não respondeu no tempo limite');
    await this.next(run.id, REPLY_TIMEOUT_HANDLE);
  }

  /** Job `ai-retry`: roda de novo a rodada do agente que esbarrou no limite da IA. */
  async aiRetry(job: AiRetryJob) {
    const run = await this.prisma.flowRun.findUnique({ where: { id: job.runId }, include: { conversation: JOB_CONV } });
    if (!run || run.status !== 'waiting' || run.currentNodeId !== job.nodeId || (run.vars as Record<string, string>)[AI_RETRY_VAR] !== job.token) return;
    if (botPaused(run.conversation)) return; // atendente assumiu: não responde por cima
    const blocked = jobBlocked(run.conversation);
    if (blocked) return this.finish(run.id, 'stopped', blocked);
    const claimed = await this.prisma.flowRun.updateMany({ where: { id: run.id, status: 'waiting', currentNodeId: job.nodeId, vars: { path: [AI_RETRY_VAR], equals: job.token } }, data: { status: 'running' } });
    if (!claimed.count) return;
    const { node } = await this.load(run.id);
    if (node?.type !== 'ai' || node.data.mode !== 'agent') return this.finish(run.id, 'failed', 'nó do agente não existe mais');
    const out = await this.agentStep(run.id, node);
    if (out === 'ended') return;
    if (out === 'wait') { await this.prisma.flowRun.update({ where: { id: run.id }, data: { status: 'waiting' } }); return; }
    return this.next(run.id, out);
  }

  // ---------- execução ----------

  private async load(runId: string) {
    const run = await this.prisma.flowRun.findUniqueOrThrow({ where: { id: runId }, include: { flow: true, conversation: { include: { contact: true, tags: true } } } });
    const def = run.flow.definition as unknown as FlowDefinition;
    return { run, def, node: def.nodes.find((n) => n.id === run.currentNodeId) };
  }

  private edgeFrom(def: FlowDefinition, nodeId: string, handle?: string) {
    return def.edges.find((e) => e.source === nodeId && (handle === undefined ? !e.sourceHandle : e.sourceHandle === handle)) ?? def.edges.find((e) => e.source === nodeId && !e.sourceHandle);
  }

  /** Vai para o próximo nó a partir do atual (pela saída `handle`) e executa. */
  private async next(runId: string, handle?: string) {
    const { run, def } = await this.load(runId);
    const edge = run.currentNodeId ? this.edgeFrom(def, run.currentNodeId, handle) : undefined;
    if (!edge) return this.finish(runId, 'done');
    await this.prisma.flowRun.update({ where: { id: runId }, data: { currentNodeId: edge.target, retries: 0 } });
    await this.advance(runId);
  }

  /** Executa nós em sequência até um que espere ou termine. */
  private async advance(runId: string) {
    for (let step = 0; step < MAX_STEPS; step++) {
      const { run, def, node } = await this.load(runId);
      if (run.status !== 'running') return;
      // pausaram no meio do avanço: congela aqui, para continuar deste nó
      if (botPaused(run.conversation)) {
        await this.prisma.flowRun.updateMany({ where: { id: runId, status: 'running' }, data: { status: 'paused', pausedFrom: 'running' } });
        return;
      }
      if (!node) return this.finish(runId, 'failed', `nó ${run.currentNodeId} não existe`);
      const vars = run.vars as Record<string, string>;
      // empresa, saudação e campos livres da ficha (docs/variaveis.md)
      const ctx = await this.interpolation.context(run.tenantId, run.conversation.contact, vars);

      try {
        switch (node.type) {
          case 'start': {
            // atraso antes da 1ª mensagem: espera como o Aguardar; a retomada segue para o próximo bloco
            const sec = Math.min(START_MAX_DELAY_SEC, Math.max(0, Number(node.data?.delaySec) || 0));
            if (sec > 0) {
              const until = new Date(Date.now() + sec * 1000);
              await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting', waitUntil: until } });
              await this.queue.add('resume', { runId }, { delay: sec * 1000, jobId: `resume-${runId}-${node.id}-${Date.now()}` });
              return;
            }
            await this.goNext(runId, def, node.id);
            continue;
          }
          case 'message': {
            const items = normalizeContent(node.data);
            const resumeAt = contentCursor(vars, node.id);
            const juntar = await this.warming(run.conversationId);
            let paused = false;
            for (let i = resumeAt ?? 0; i < items.length; i++) {
              // intervalo antes da mensagem i (vale também na primeira; a retomada já esperou)
              const gap = contentDelaySec(items[i]);
              const delay = i !== resumeAt ? gap : 0;
              if (delay > 0) {
                await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting', waitUntil: new Date(Date.now() + delay * 1000), vars: { ...vars, [CONTENT_VAR]: `${node.id}:${i}` } } });
                await this.queue.add('resume', { runId }, { delay: delay * 1000, jobId: `resume-${runId}-${node.id}-${i}-${Date.now()}` });
                paused = true;
                break;
              }
              // número aquecendo: textos seguidos a poucos segundos saem numa mensagem só (mesma ordem,
              // metade dos envios no teto de automáticas/h). O cursor continua no índice original.
              const n = juntar ? quickTextRun(items, i) : 1;
              // o atraso também vale como piso desde a ENTREGA da anterior (mídia lenta não o encurta)
              await this.sendItem(run.conversationId, mergedItem(items, i, n), ctx, gap * 1000);
              i += n - 1;
            }
            if (paused) return;
            if (resumeAt !== undefined) {
              const { [CONTENT_VAR]: _done, ...rest } = vars;
              void _done;
              await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: rest } });
            }
            await this.goNext(runId, def, node.id);
            continue;
          }
          case 'connect_flow':
            return this.connectFlow(run, node, vars);
          case 'question':
            // "Salvar" sem texto só espera: a pergunta veio de um bloco anterior
            if (node.data.text) await this.send(run.conversationId, interpolate(node.data.text, ctx));
            await this.awaitReply(runId, node);
            return; // espera resposta do contato
          case 'menu':
            await this.sendMenu(run.conversationId, interpolate(node.data.text, ctx), node.data.options.map((o) => ({ id: o.id, title: o.label })));
            await this.awaitReply(runId, node);
            return;
          case 'condition': {
            const handle = await this.evaluate(node, run.conversation, ctx);
            await this.goNext(runId, def, node.id, handle);
            continue;
          }
          case 'action': {
            const out = await this.act(node, run);
            if (out === 'ended') return;
            // webhook com falha: saída "Erro" se ligada (goNext cai na saída normal se não estiver)
            await this.goNext(runId, def, node.id, out);
            continue;
          }
          case 'wait': {
            const until = await this.waitUntil(run.tenantId, run.conversation.numberId, node);
            const ms = Math.max(0, until.getTime() - Date.now());
            await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting', waitUntil: until } });
            await this.queue.add('resume', { runId }, { delay: ms, jobId: `resume-${runId}-${node.id}-${Date.now()}` });
            return;
          }
          case 'variable': {
            const ops = node.data.assignments ?? [];
            // datas usam sempre o fuso configurado pelo cliente
            const timezone = ops.some((a) => a.op === 'now' || a.op?.startsWith('date_')) ? (await this.tenantSettings.get(run.tenantId)).timezone : 'America/Sao_Paulo';
            const { vars: next, problems } = applyAssignments(vars, ops, { contact: ctx.contact, globals: ctx.globals, now: new Date(), timezone });
            if (problems.length) await this.warnTeam(run, `Manipulador: ${problems.join(' ')}`);
            await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: next } });
            await this.goNext(runId, def, node.id);
            continue;
          }
          case 'randomizer': {
            const branch = pickWeighted(node.data.branches ?? []);
            if (!branch) return this.finish(runId, 'failed', 'randomizador sem ramos com peso');
            await this.goNext(runId, def, node.id, branch.id);
            continue;
          }
          case 'http': {
            // API externa: grava as variáveis lidas da resposta e sai por Sucesso ou Erro
            const out = await runHttpRequest(node.data, ctx);
            await saveHttpContactMappings(this.prisma, run.tenantId, run.conversationId, node.data, out);
            if (!out.ok) this.log.warn(`API externa do fluxo ${run.flowId} (nó ${node.id}): ${out.error}`);
            if (Object.keys(out.vars).length) await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, ...out.vars } } });
            await this.goNext(runId, def, node.id, out.ok ? undefined : WEBHOOK_ERROR_HANDLE);
            continue;
          }
          case 'distributor': {
            const ok = await this.distribute(node, run);
            await this.goNext(runId, def, node.id, ok ? 'done' : 'fallback');
            continue;
          }
          case 'end':
            if (node.data.closeConversation) await this.conversations.setStatusSystem(run.conversationId, 'closed');
            return this.finish(runId, 'done');
          case 'ai': {
            const out = node.data.mode === 'agent' ? await this.agentStep(runId, node) : await this.aiStep(run, node, ctx);
            // o agente transferiu ou encerrou: o run já terminou
            if (out === 'ended') return;
            if (out === 'wait') {
              // modo conversa: fica no mesmo nó esperando a próxima mensagem do contato
              await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting' } });
              return;
            }
            await this.goNext(runId, def, node.id, out);
            continue;
          }
          case 'schedule': {
            // mini-máquina: serviço → profissional → horário → confirma. Estado em vars._sched
            const st = await this.scheduleStep(runId, node, run.conversationId, run.tenantId, vars, undefined);
            if (st === 'wait') { await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting' } }); return; }
            await this.goNext(runId, def, node.id, st);
            continue;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.log.error(`run ${runId} nó ${node.id}: ${msg}`);
        return this.finish(runId, 'failed', msg);
      }
    }
    await this.finish(runId, 'failed', 'limite de passos excedido (loop?)');
  }

  private async goNext(runId: string, def: FlowDefinition, nodeId: string, handle?: string) {
    const edge = this.edgeFrom(def, nodeId, handle);
    if (!edge) {
      await this.finish(runId, 'done');
      // sinaliza para o loop parar: status deixa de ser running
      return;
    }
    await this.prisma.flowRun.update({ where: { id: runId }, data: { currentNodeId: edge.target, retries: 0 } });
  }

  /**
   * Espera a resposta do contato no Salvar/Menu. Com tempo limite, grava `waitUntil` e agenda o
   * job `reply-timeout`; cada nova espera (nova tentativa) recomeça a contagem.
   */
  private async awaitReply(runId: string, node: Extract<FlowNode, { type: 'question' | 'menu' }>) {
    const minutes = Math.max(0, Number(node.data.timeoutMinutes) || 0);
    let until: Date | null = null;
    if (minutes && node.data.timeoutBusinessHours) {
      // conta só dentro do horário de atendimento (quadro do número da conversa)
      const run = await this.prisma.flowRun.findUniqueOrThrow({ where: { id: runId }, select: { tenantId: true, conversation: { select: { numberId: true } } } });
      until = await this.schedules.addOpenMinutes(run.tenantId, run.conversation.numberId, new Date(), minutes);
    } else if (minutes) {
      until = new Date(Date.now() + minutes * 60_000);
    }
    await this.prisma.flowRun.update({ where: { id: runId }, data: { status: 'waiting', waitUntil: until } });
    if (until) {
      await this.queue.add('reply-timeout', { runId, nodeId: node.id, until: until.toISOString() }, { delay: Math.max(0, until.getTime() - Date.now()), jobId: `timeout-${runId}-${node.id}-${until.getTime()}`, removeOnComplete: true });
    }
  }

  /** Resposta do contato chegou num nó Perguntar/Menu. */
  private async deliverAnswer(run: FlowRun, message: Message) {
    // o contato respondeu: saltos entre fluxos daqui em diante não são loop automático
    if ((run.vars as Record<string, string>)[HOPS_VAR]) {
      const { [HOPS_VAR]: _hops, ...rest } = run.vars as Record<string, string>;
      void _hops;
      run = await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars: rest } });
    }
    const { def, node } = await this.load(run.id);
    if (!node) return this.finish(run.id, 'failed', 'nó atual inexistente');
    const answer = (message.text ?? '').trim();
    const replyId = (message.raw as { interactiveReplyId?: string } | null)?.interactiveReplyId;

    if (node.type === 'question' || node.type === 'menu') {
      // disputa com o tempo limite: só segue quem tirar o run de "waiting" primeiro
      const claimed = await this.prisma.flowRun.updateMany({ where: { id: run.id, status: 'waiting', currentNodeId: node.id }, data: { status: 'running', waitUntil: null } });
      if (!claimed.count) return;
    }
    if (node.type === 'question') {
      if (!validAnswer(answer, node.data.validation)) return this.retry(run, node.data.maxRetries, node.data.invalidText ?? 'Não entendi. Pode repetir?', RETRIES_EXHAUSTED_HANDLE);
      const vars = { ...(run.vars as Record<string, string>), [node.data.varName]: answer };
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars, status: 'running' } });
      if (node.data.contactField) await saveFlowContactField(this.prisma, run.tenantId, run.conversationId, node.data.contactField, answer);
      return this.next(run.id, undefined);
    }
    if (node.type === 'menu') {
      const chosen = choose(node.data.options.map((o) => ({ id: o.id, title: o.label })), answer, replyId);
      if (!chosen) return this.retry(run, node.data.maxRetries, node.data.invalidText ?? 'Opção inválida. Responda com o número da opção.', RETRIES_EXHAUSTED_HANDLE);
      const vars = { ...(run.vars as Record<string, string>), [`menu_${node.id}`]: chosen.title };
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars, status: 'running' } });
      return this.next(run.id, chosen.id);
    }
    if (node.type === 'ai' && node.data.mode === 'agent') {
      // uma rodada por vez: duas mensagens seguidas não geram duas respostas (a segunda entra no histórico)
      const claimed = await this.prisma.flowRun.updateMany({ where: { id: run.id, status: 'waiting', currentNodeId: node.id }, data: { status: 'running' } });
      if (!claimed.count) return;
      const out = await this.agentStep(run.id, node);
      if (out === 'ended') return;
      if (out === 'wait') { await this.prisma.flowRun.update({ where: { id: run.id }, data: { status: 'waiting' } }); return; }
      return this.next(run.id, out);
    }
    if (node.type === 'ai') {
      const vars = run.vars as Record<string, string>;
      const out = await this.aiStep(run as never, node, { contact: { name: null, phone: '' }, vars });
      if (out === 'wait') return; // continua conversando
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { status: 'running' } });
      return this.next(run.id, out);
    }
    if (node.type === 'schedule') {
      const st = await this.scheduleStep(run.id, node, run.conversationId, run.tenantId, run.vars as Record<string, string>, answer, replyId);
      if (st === 'wait') return; // continua esperando
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { status: 'running' } });
      return this.next(run.id, st);
    }
    // nó 'wait' recebendo mensagem: ignora, continua esperando o tempo
  }

  /**
   * Nó de IA. Devolve a saída a seguir: 'done' (respondeu), o id do rótulo (classificou)
   * ou 'fallback'. **Nunca lança**: se a IA falhar, o fluxo segue pelo fallback e o
   * contato é entregue a um humano em vez de ficar sem resposta.
   */
  private async aiStep(
    run: FlowRun & { conversation: Conversation & { contact: { name: string | null; phone: string } } },
    node: Extract<FlowNode, { type: 'ai' }>,
    ctx: { contact: { name: string | null; phone: string }; vars: Record<string, string> },
  ): Promise<string> {
    try {
      await this.ai.assertFeature(run.tenantId, 'ai_flows');
      const last = await this.prisma.message.findFirst({
        where: { conversationId: run.conversationId, direction: 'in' },
        orderBy: { createdAt: 'desc' },
        select: { text: true },
      });

      if (node.data.mode === 'classify') {
        const labels = node.data.labels ?? [];
        if (!last?.text?.trim() || !labels.length) return 'fallback';
        const answer = await this.ai.flowClassify({
          tenantId: run.tenantId,
          conversationId: run.conversationId,
          instructions: node.data.instructions,
          labels,
          text: last.text,
        });
        // o modelo responde o id; aceitamos também o rótulo por extenso
        const chosen = choose(labels.map((l) => ({ id: l.id, title: l.label })), answer);
        return chosen?.id ?? 'fallback';
      }

      const history = await this.prisma.message.findMany({
        where: { conversationId: run.conversationId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { direction: true, text: true, internal: true },
      });
      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: run.tenantId }, select: { name: true } });
      const text = await this.ai.flowAnswer({
        tenantId: run.tenantId,
        conversationId: run.conversationId,
        businessName: tenant.name,
        instructions: interpolate(node.data.instructions, ctx),
        // preço/PIX/horário da empresa podem vir de variáveis ({{pix_chave}}) — docs/variaveis.md
        knowledge: node.data.knowledge ? interpolate(node.data.knowledge, ctx) : node.data.knowledge,
        history: [...history].reverse(),
      });
      await this.send(run.conversationId, text);

      // modo conversa: responde e espera a próxima mensagem, até o limite de turnos
      const turns = Number(ctx.vars._aiTurns ?? 0) + 1;
      const vars: Record<string, string> = { ...ctx.vars, _aiTurns: String(turns) };
      if (node.data.varName) vars[node.data.varName] = text;
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });

      const outcome = afterAiAnswer(turns, node.data);
      if (outcome === 'done' && node.data.keepTalking) {
        this.log.log(`IA atingiu o limite de ${turns} respostas no fluxo ${run.flowId}; seguindo pela saída normal`);
      }
      return outcome;
    } catch (err) {
      this.log.warn(`IA no fluxo ${run.flowId}: ${err instanceof Error ? err.message : err}`);
      if (node.data.fallbackText) await this.send(run.conversationId, node.data.fallbackText).catch(() => undefined);
      return 'fallback';
    }
  }

  /**
   * Bloco IA em modo Agente (docs/agente-ia.md): uma rodada do agente com etapas. Responde, executa
   * as ações que o código conferiu (etiqueta, dado do contato, transferir, chamar atendente,
   * encerrar) com nota interna de cada uma, e guarda a etapa em `vars._agentStage`.
   * Devolve 'wait' (continua conversando), 'done' (a IA concluiu), 'fallback' (falhou, limite de
   * respostas, agente desligado) ou 'ended' (transferiu/encerrou: o run acabou aqui).
   * **Nunca lança**: qualquer erro vira 'fallback', que o fluxo liga a um humano.
   */
  private async agentStep(runId: string, node: Extract<FlowNode, { type: 'ai' }>): Promise<'wait' | 'done' | 'fallback' | 'ended'> {
    const run = await this.prisma.flowRun.findUniqueOrThrow({ where: { id: runId }, include: { flow: true, conversation: { include: { contact: true } } } });
    const nota = (t: string) => this.conversations.systemNote(run.conversationId, t).catch(() => undefined);
    // a rodada que roda agora consome a nova tentativa pendente (o job antigo fica sem efeito)
    const { [AI_RETRY_VAR]: _pendente, [AI_RETRY_N_VAR]: retriesRaw, ...vars } = run.vars as Record<string, string>;
    void _pendente;
    const retries = Number(retriesRaw ?? 0);
    try {
      await this.ai.assertFeature(run.tenantId, 'ai_flows');
      if (!node.data.aiAgentId) return 'fallback';
      const agent = await this.aiAgents.config(run.tenantId, node.data.aiAgentId);
      if (!agent.isActive) { await nota(`🤖 Agente "${agent.name}" está desligado: conversa entregue para a equipe.`); return 'fallback'; }
      const turns = Number(vars._aiTurns ?? 0);
      // freio de custo: passou do limite, entrega para humano
      if (turns >= agent.maxReplies) { await nota(`🤖 Agente "${agent.name}" chegou ao limite de ${agent.maxReplies} respostas nesta conversa.`); return 'fallback'; }

      const history = await this.prisma.message.findMany({
        where: { conversationId: run.conversationId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { direction: true, text: true, internal: true },
      });
      const turn = await this.aiAgents.turn({
        tenantId: run.tenantId, agent, stageId: vars._agentStage, history: [...history].reverse(),
        contactName: run.conversation.contact.name, conversationId: run.conversationId,
      });
      if (turn.rejected.length) this.log.warn(`agente ${node.data.aiAgentId} (run ${runId}) pediu e foi recusado: ${turn.rejected.join('; ')}`);
      if (turn.reply) await this.send(run.conversationId, turn.reply);
      await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, _aiTurns: String(turns + 1), _agentStage: turn.stageId } } });
      if (turn.stageId !== (vars._agentStage ?? agent.stages[0]?.id)) {
        await nota(`🤖 Agente "${agent.name}": etapa "${agent.stages.find((x) => x.id === turn.stageId)?.name ?? turn.stageId}".`);
      }

      for (const a of turn.actions) {
        await nota(`🤖 Agente "${agent.name}" ${describeAction(a, turn.catalog)}.`);
        const acao = (data: Extract<FlowNode, { type: 'action' }>['data']) => this.act({ id: node.id, type: 'action', position: { x: 0, y: 0 }, data } as Extract<FlowNode, { type: 'action' }>, run);
        switch (a.tool) {
          case 'add_tag':
            // vai para o atendimento ou para o contato conforme o tipo da tag (`act`)
            await acao({ kind: 'add_tag', tagId: a.tagId });
            break;
          case 'set_contact_field':
            await saveFlowContactField(this.prisma, run.tenantId, run.conversationId, a.field, a.value);
            break;
          case 'transfer_department':
            await acao({ kind: 'set_department', departmentId: a.departmentId });
            await this.handoff(runId, `agente de IA transferiu${a.reason ? `: ${a.reason}` : ''}`);
            return 'ended';
          case 'handoff':
            await this.handoff(runId, `agente de IA chamou um atendente${a.reason ? `: ${a.reason}` : ''}`);
            return 'ended';
          case 'close':
            await acao({ kind: 'set_status', status: 'closed', outcome: a.outcome, closeReasonId: a.closeReasonId });
            await this.finish(runId, 'done', 'agente de IA encerrou');
            return 'ended';
        }
      }
      return turn.done ? 'done' : 'wait';
    } catch (err) {
      // IA no limite do plano grátis: em vez de entregar para humano, tenta de novo daqui a pouco
      if (err instanceof AiBusyError && !err.daily && retries < AI_RETRY_MAX && err.retryAfterMs <= AI_RETRY_MAX_WAIT_MS) {
        const token = randomUUID();
        const delay = err.retryAfterMs + Math.floor(Math.random() * 5000); // espalha quem ficou esperando junto
        await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, [AI_RETRY_VAR]: token, [AI_RETRY_N_VAR]: String(retries + 1) } } });
        await this.queue.add('ai-retry', { runId, nodeId: node.id, token }, { delay, jobId: `ai-retry-${runId}-${token}`, removeOnComplete: true });
        if (!retries) await nota(err.slow ? `🤖 IA (Google) lenta agora: tentando de novo em ~${Math.ceil(delay / 1000)}s.` : `🤖 IA no limite de pedidos do plano grátis: respondendo em ~${Math.ceil(delay / 1000)}s.`);
        return 'wait';
      }
      if (err instanceof AiBusyError) await nota(`🤖 ${err.daily ? 'O limite diário do plano grátis da IA acabou' : err.slow ? 'A IA (Google) continuou sem responder' : 'A IA continuou no limite do plano grátis'}: conversa entregue para a equipe.`);
      this.log.warn(`agente de IA no fluxo ${run.flowId}: ${err instanceof Error ? err.message : err}`);
      if (node.data.fallbackText) await this.send(run.conversationId, node.data.fallbackText).catch(() => undefined);
      return 'fallback';
    }
  }

  /**
   * Passo do agendamento. Devolve 'wait' (mandou pergunta, espera resposta), 'done' (agendou)
   * ou 'fallback' (não conseguiu / desistiu). O estado fica em vars._sched (JSON).
   */
  private async scheduleStep(runId: string, node: Extract<FlowNode, { type: 'schedule' }>, conversationId: string, tenantId: string, vars: Record<string, string>, answer?: string, replyId?: string): Promise<'wait' | 'done' | 'fallback'> {
    type S = { step: 'service' | 'pro' | 'slot' | 'confirm'; serviceId?: string; professionalId?: string; services?: { id: string; name: string }[]; pros?: { id: string; name: string }[]; slots?: { startAt: string; label: string }[]; chosen?: { startAt: string; label: string }; misses?: number };
    const state: S = vars._sched ? JSON.parse(vars._sched) : { step: 'service' };
    const save = async (s: S) => { await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, _sched: JSON.stringify(s) } } }); };
    const send = (t: string) => this.send(conversationId, t);
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    const pick = <T extends { id: string; name: string }>(list: T[], a?: string) => choose(list.map((x) => ({ ...x, title: x.name })), a ?? '', replyId) as T | undefined;
    const asOpts = (items: { id: string; name: string }[]) => items.map((x) => ({ id: x.id, title: x.name.slice(0, 24), description: x.name.length > 24 ? x.name : undefined }));
    const cancelWords = /^(cancelar|sair|desistir|não|nao|parar)$/i;
    if (answer && cancelWords.test(answer.trim())) { await send('Tudo bem, agendamento cancelado. Se precisar, é só chamar.'); return 'fallback'; }

    /**
     * Resposta não entendida. Repetir o menu para sempre deixa o contato preso ouvindo
     * "não entendi" — depois de algumas tentativas, entrega para um humano.
     */
    const naoEntendi = async (repetir: () => Promise<void>): Promise<'wait' | 'fallback'> => {
      const r = onScheduleMiss(state.misses ?? 0);
      state.misses = r.misses;
      if (r.action === 'handoff') {
        await send('Vou chamar um atendente para te ajudar com o agendamento, um momento.');
        return 'fallback';
      }
      await save(state);
      await repetir();
      return 'wait';
    };

    // 1) serviço
    if (state.step === 'service') {
      if (node.data.serviceId) { state.serviceId = node.data.serviceId; state.step = 'pro'; }
      else if (!state.services) {
        const services = await this.prisma.service.findMany({ where: { tenantId, isActive: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
        if (!services.length) { await send('Ainda não há serviços cadastrados para agendar.'); return 'fallback'; }
        state.services = services.map((s) => ({ id: s.id, name: `${s.name} (${s.durationMin} min${Number(s.price) ? `, R$ ${Number(s.price).toFixed(0)}` : ''})` }));
        await save(state);
        await this.sendMenu(conversationId, node.data.intro ?? 'Vamos agendar! Qual serviço você quer?', asOpts(state.services), 'Ver serviços');
        return 'wait';
      } else {
        const c = pick(state.services, answer);
        if (!c) return naoEntendi(() => this.sendMenu(conversationId, 'Não entendi. Escolha o serviço:', asOpts(state.services!), 'Ver serviços'));
        state.serviceId = c.id; state.step = 'pro'; state.misses = 0;
      }
    }
    // 2) profissional
    if (state.step === 'pro') {
      if (node.data.professionalId) { state.professionalId = node.data.professionalId; state.step = 'slot'; }
      else if (!state.pros) {
        const pros = await this.prisma.professional.findMany({ where: { tenantId, isActive: true }, orderBy: { name: 'asc' } });
        if (!pros.length) { await send('Ainda não há profissionais cadastrados.'); return 'fallback'; }
        if (pros.length === 1) { state.professionalId = pros[0].id; state.step = 'slot'; }
        else {
          state.pros = pros.map((p) => ({ id: p.id, name: p.name }));
          await save(state);
          await this.sendMenu(conversationId, 'Com quem você prefere?', asOpts(state.pros), 'Ver profissionais');
          return 'wait';
        }
      } else {
        const c = pick(state.pros, answer);
        if (!c) return naoEntendi(() => this.sendMenu(conversationId, 'Escolha o profissional:', asOpts(state.pros!), 'Ver profissionais'));
        state.professionalId = c.id; state.step = 'slot'; state.misses = 0;
      }
    }
    // 3) horário
    if (state.step === 'slot') {
      if (!state.slots) {
        const slots = await this.scheduling.availability(tenantId, state.professionalId!, state.serviceId!, new Date(), undefined, Math.max(1, node.data.maxSlots || 6));
        if (!slots.length) { await send('Não encontrei horários livres nos próximos dias. Vou chamar alguém para te ajudar.'); return 'fallback'; }
        state.slots = slots.map((s) => ({ startAt: s.startAt.toISOString(), label: s.label }));
        await save(state);
        await this.sendMenu(conversationId, 'Estes são os próximos horários livres. Escolha um (ou responda "mais" para ver outros):', [...state.slots.map((s) => ({ id: s.startAt, title: s.label })), { id: '__more', title: 'Ver mais horários' }], 'Ver horários');
        return 'wait';
      }
      if (/^mais$/i.test((answer ?? '').trim())) {
        const last = new Date(state.slots[state.slots.length - 1].startAt);
        const more = await this.scheduling.availability(tenantId, state.professionalId!, state.serviceId!, last, undefined, Math.max(1, node.data.maxSlots || 6));
        if (!more.length) { await send('Não há mais horários nos próximos dias. Escolha um dos anteriores ou responda "cancelar".'); return 'wait'; }
        state.slots = more.map((s) => ({ startAt: s.startAt.toISOString(), label: s.label }));
        await save(state);
        await this.sendMenu(conversationId, 'Mais horários:', [...state.slots.map((s) => ({ id: s.startAt, title: s.label })), { id: '__more', title: 'Ver mais horários' }], 'Ver horários');
        return 'wait';
      }
      if (replyId === '__more' || Number(answer) === state.slots.length + 1) return this.scheduleStep(runId, node, conversationId, tenantId, vars, 'mais', undefined);
      const c = choose(state.slots.map((s) => ({ id: s.startAt, title: s.label })), answer ?? '', replyId);
      if (!c) return naoEntendi(() => send('Escolha um dos horários, responda "mais" para outros ou "cancelar".'));
      state.chosen = { startAt: c.id, label: c.title }; state.step = 'confirm'; state.misses = 0;
      const svc = await this.prisma.service.findUniqueOrThrow({ where: { id: state.serviceId! } });
      const pro = await this.prisma.professional.findUniqueOrThrow({ where: { id: state.professionalId! } });
      await save(state);
      await this.sendMenu(conversationId, `Confirmar *${svc.name}* com *${pro.name}* em *${c.title}*?`, [{ id: 'yes', title: 'Sim, confirmar' }, { id: 'other', title: 'Outro horário' }]);
      return 'wait';
    }
    // 4) confirmação
    if (state.step === 'confirm') {
      const a = replyId === 'yes' ? '1' : replyId === 'other' ? '2' : (answer ?? '').trim();
      if (a === '2') { state.step = 'slot'; state.slots = undefined; state.chosen = undefined; await save(state); return this.scheduleStep(runId, node, conversationId, tenantId, { ...vars, _sched: JSON.stringify(state) }, undefined); }
      if (a !== '1' && !/^(sim|s|ok|confirmar)$/i.test(a)) {
        return naoEntendi(() => this.sendMenu(conversationId, 'Confirma o horário?', [{ id: 'yes', title: 'Sim, confirmar' }, { id: 'other', title: 'Outro horário' }]));
      }
      try {
        const appt = await this.scheduling.create(tenantId, { professionalId: state.professionalId!, serviceId: state.serviceId!, contactId: conv.contactId, startAt: new Date(state.chosen!.startAt), conversationId, source: 'flow' });
        const text = (node.data.confirmText ?? 'Agendado! {{servico}} com {{profissional}} em {{horario}}. Te lembro um dia antes. 💈')
          .replace('{{servico}}', appt.service.name).replace('{{profissional}}', appt.professional.name).replace('{{horario}}', state.chosen!.label);
        await send(text);
        await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, _sched: undefined, agendamento: state.chosen!.label, servico: appt.service.name, profissional: appt.professional.name } } });
        return 'done';
      } catch (err) {
        // horário ocupado no meio tempo → oferece de novo
        state.step = 'slot'; state.slots = undefined; await save(state);
        await send(`${err instanceof Error ? err.message : 'Esse horário não está mais disponível.'}`);
        return this.scheduleStep(runId, node, conversationId, tenantId, { ...vars, _sched: JSON.stringify(state) }, undefined);
      }
    }
    return 'fallback';
  }

  private async retry(run: FlowRun, maxRetries: number, invalidText: string, fallbackHandle?: string) {
    const retries = run.retries + 1;
    if (retries > Math.max(0, maxRetries)) {
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { status: 'running', retries: 0 } });
      const { def } = await this.load(run.id);
      const fb = fallbackHandle && run.currentNodeId ? this.edgeFrom(def, run.currentNodeId, fallbackHandle) : undefined;
      if (fb && fb.sourceHandle === fallbackHandle) return this.next(run.id, fallbackHandle);
      // sem saída de fallback: entrega para humano
      await this.handoff(run.id, 'contato não respondeu como esperado');
      return;
    }
    await this.prisma.flowRun.update({ where: { id: run.id }, data: { retries } });
    const { node: cur } = await this.load(run.id);
    if (cur?.type !== 'menu' && cur?.type !== 'question') return;
    // volta a esperar ANTES de reenviar: resposta rápida do contato não pode achar o run "running"
    await this.awaitReply(run.id, cur);
    if (cur.type === 'menu') await this.sendMenu(run.conversationId, invalidText, cur.data.options.map((o) => ({ id: o.id, title: o.label })));
    else await this.send(run.conversationId, invalidText);
  }

  // ---------- nós ----------

  /** Devolve 'ended' (o run acabou aqui), a saída a seguir ('error' do webhook) ou undefined (saída normal). */
  private async act(node: Extract<FlowNode, { type: 'action' }>, run: FlowRun & { flow: { name: string }; conversation: Conversation & { contact: InterpolateCtx['contact'] & { id: string } } }): Promise<'ended' | string | undefined> {
    const d = node.data;
    switch (d.kind) {
      case 'add_tag': {
        if (!d.tagId) break;
        // tag apagada (ou de outro tenant) depois do fluxo montado: pula o nó e segue — antes a FK
        // derrubava a execução inteira e o contato ficava sem o resto do fluxo
        const tag = await this.prisma.tag.findFirst({ where: { id: d.tagId, tenantId: run.tenantId }, select: { kind: true } });
        if (!tag) {
          await this.warnTeam(run, 'Adicionar tag: a tag escolhida foi apagada. O fluxo seguiu sem marcar — escolha a tag de novo no fluxo.');
          break;
        }
        // mesma troca do chat: sai só quem conflita direto com a tag marcada
        const opostas = [...((await conflictMap(this.prisma, [d.tagId])).get(d.tagId) ?? [])];
        // o tipo da tag decide onde ela vai (o `scope` gravado no nó é do formato antigo)
        if (tagScopeOf(tag.kind) === 'contact') {
          if (opostas.length) await this.prisma.contactTag.deleteMany({ where: { contactId: run.conversation.contactId, tagId: { in: opostas } } });
          await this.prisma.contactTag.upsert({ where: { contactId_tagId: { contactId: run.conversation.contactId, tagId: d.tagId } }, create: { contactId: run.conversation.contactId, tagId: d.tagId }, update: {} });
        } else {
          if (opostas.length) await this.prisma.conversationTag.deleteMany({ where: { conversationId: run.conversationId, tagId: { in: opostas } } });
          await this.prisma.conversationTag.upsert({ where: { conversationId_tagId: { conversationId: run.conversationId, tagId: d.tagId } }, create: { conversationId: run.conversationId, tagId: d.tagId }, update: {} });
        }
        break;
      }
      case 'remove_tag': {
        if (!d.tagId) break;
        const tag = await this.prisma.tag.findFirst({ where: { id: d.tagId, tenantId: run.tenantId }, select: { kind: true } });
        if (!tag) break;
        if (tagScopeOf(tag.kind) === 'contact') await this.prisma.contactTag.deleteMany({ where: { contactId: run.conversation.contactId, tagId: d.tagId } });
        else await this.prisma.conversationTag.deleteMany({ where: { conversationId: run.conversationId, tagId: d.tagId } });
        break;
      }
      case 'assign':
        if (d.agentId) await this.prisma.conversation.update({ where: { id: run.conversationId }, data: { assigneeId: d.agentId, status: 'in_progress' } });
        break;
      case 'set_status': {
        if (!d.status) break;
        // consultor da pesquisa: o dono ANTES de encerrar (como no encerramento pelo painel)
        const dono = d.status === 'closed' && d.surveyId ? (await this.prisma.conversation.findUnique({ where: { id: run.conversationId }, select: { assigneeId: true } }))?.assigneeId ?? null : null;
        if (d.status !== 'closed' || !d.outcome) {
          // "Sem resultado e fora dos relatórios": só encerra, o atendimento não conta em nada
          await this.conversations.setStatusSystem(run.conversationId, d.status, { ignoreInReports: d.status === 'closed' && !!d.ignoreInReports });
          if (d.status === 'closed' && d.surveyId) await this.surveyAfterClose(run, d.surveyId, dono);
          break;
        }
        // encerrar com resultado: conta nos relatórios em nome do dono da conversa
        let value: number | null = null;
        if (d.outcome === 'won' && d.saleValue?.trim()) {
          const texto = interpolate(d.saleValue, await this.interpolation.context(run.tenantId, run.conversation.contact, run.vars as Record<string, string>));
          value = parseMoneyText(texto);
          if (value == null) await this.warnTeam(run, `Encerrar conversa: o valor da venda (“${texto.slice(0, 60)}”) não é um valor válido. Encerrou como venda sem valor (não soma no faturamento).`);
        }
        const avisos = await this.conversations.closeByFlow(run.conversationId, { outcome: d.outcome, value, closeReasonId: d.closeReasonId ?? null, flowName: run.flow.name });
        for (const a of avisos) await this.warnTeam(run, a);
        if (d.surveyId) await this.surveyAfterClose(run, d.surveyId, dono);
        break;
      }
      case 'handoff':
        await this.handoff(run.id, 'transferido para humano pelo fluxo', d.agentId);
        return 'ended';
      case 'set_department': {
        // sem departamento escolhido = card importado ainda não reconfigurado: não mexe
        if (!d.departmentId) break;
        const ok = await this.conversations.setDepartmentSystem(run.conversationId, d.departmentId === DEPARTMENT_NONE ? null : d.departmentId);
        if (!ok) await this.warnTeam(run, 'Definir departamento: o departamento não existe mais ou está desativado. A conversa ficou no departamento em que estava.');
        break;
      }
      case 'webhook':
        return this.webhook(d, run);
      case 'create_ticket':
        await this.createTicket(d, run);
        return undefined;
      case 'set_var': {
        if (!d.varName) break;
        const vars = { ...(run.vars as Record<string, string>) };
        vars[d.varName] = interpolate(d.value ?? '', await this.interpolation.context(run.tenantId, run.conversation.contact, vars));
        await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });
        return undefined;
      }
    }
    this.gateway.emitConversation(run.tenantId, await this.prisma.conversation.findUniqueOrThrow({ where: { id: run.conversationId } }));
    return undefined;
  }

  /**
   * Ação "Abrir ticket" (docs/tickets.md#pelo-fluxo). Título, detalhes e campos com as variáveis do
   * fluxo; o número vai para `{{ticket}}` (ou a variável escolhida) para o fluxo responder o protocolo.
   * Nunca para o fluxo: falha (fora do plano, erro) ou campo faltando vira aviso à equipe.
   */
  private async createTicket(d: Extract<FlowNode, { type: 'action' }>['data'], run: FlowRun & { flow: { name: string }; conversation: { contact: InterpolateCtx['contact'] & { id: string } } }) {
    const vars = { ...(run.vars as Record<string, string>) };
    const ctx = await this.interpolation.context(run.tenantId, run.conversation.contact, vars);
    const fields = Object.fromEntries(Object.entries(d.ticketFields ?? {}).map(([k, v]) => [k, interpolate(v ?? '', ctx).trim()]));
    try {
      const t = await this.tickets.createSystem(run.tenantId, {
        title: interpolate(d.ticketTitle ?? '', ctx),
        description: d.ticketDescription ? interpolate(d.ticketDescription, ctx) : undefined,
        priority: d.ticketPriority,
        departmentId: d.departmentId || null,
        responsibleId: d.agentId || null,
        conversationId: run.conversationId,
        typeId: d.ticketTypeId || null,
        fields,
        dueDays: d.ticketDueDays ?? null,
        source: 'flow',
        originName: run.flow.name,
      });
      vars[d.ticketVar || 'ticket'] = String(t.number);
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });
      for (const w of t.warnings) await this.warnTeam(run, `Abrir ticket #${t.number}: ${w}.`);
    } catch (err) {
      vars[d.ticketVar || 'ticket'] = '';
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });
      await this.warnTeam(run, `Abrir ticket: não abriu (${err instanceof Error ? err.message : err}). O fluxo seguiu.`);
    }
  }

  /**
   * Ação "Chamar webhook". Corpo vazio = JSON com o contexto da conversa (formato antigo); com
   * corpo, as {{variáveis}} entram com escape de JSON quando o corpo é JSON. Falha (rede, tempo
   * limite, endereço interno, status ≠ 2xx) → saída "Erro" (sem ela, segue pela normal, como
   * antes); a resposta guardada fica vazia.
   */
  private async webhook(d: Extract<FlowNode, { type: 'action' }>['data'], run: FlowRun & { conversation: { contact: InterpolateCtx['contact'] & { id: string } } }): Promise<string | undefined> {
    if (!d.url) return undefined; // URL removida na importação: o card mostra "Reconfigurar"
    const vars = { ...(run.vars as Record<string, string>) };
    const ctx = await this.interpolation.context(run.tenantId, run.conversation.contact, vars);
    const method = d.method ?? 'POST';
    const headers = (d.headers ?? []).map((h) => ({ key: h.key, value: interpolate(h.value ?? '', ctx) }));
    const contentType = headers.find((h) => h.key.trim().toLowerCase() === 'content-type')?.value ?? 'application/json';
    const body = d.body?.trim()
      ? interpolate(d.body, ctx, /json/i.test(contentType) ? jsonEscape : undefined)
      : JSON.stringify({
        event: 'flow.webhook',
        flowId: run.flowId,
        conversationId: run.conversationId,
        contact: { name: run.conversation.contact.name, phone: run.conversation.contact.phone },
        vars: Object.fromEntries(Object.entries(vars).filter(([k]) => !k.startsWith('_'))),
      });
    const timeoutSec = Math.min(WEBHOOK_MAX_TIMEOUT_SEC, Math.max(1, Number(d.timeoutSec) || WEBHOOK_DEFAULT_TIMEOUT_SEC));
    let handle: string | undefined;
    try {
      const res = await callWebhook(interpolate(d.url, ctx, encodeURIComponent), { method, headers, body, timeoutMs: timeoutSec * 1000 });
      if (d.responseVar) vars[d.responseVar] = res.body;
    } catch (err) {
      // webhook fora do ar não para o atendimento: registra e sai por "Erro"
      this.log.warn(`webhook do fluxo ${run.flowId}: ${err instanceof Error ? err.message : err}`);
      if (d.responseVar) vars[d.responseVar] = '';
      handle = WEBHOOK_ERROR_HANDLE;
    }
    if (d.responseVar) await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });
    return handle;
  }

  /**
   * Conectar com outro fluxo: este run termina e o destino começa do início, com as variáveis
   * deste (menos as internas). Destino apagado/desativado ou saltos demais seguidos (A → B → A…)
   * não saltam: registra, avisa a equipe e entrega a conversa para um atendente — quem já está
   * atribuído continua com ela; sem ninguém, vai para "Aguardando".
   */
  private async connectFlow(run: FlowRun & { flow: { name: string }; conversation: { assigneeId: string | null } }, node: Extract<FlowNode, { type: 'connect_flow' }>, vars: Record<string, string>) {
    const hops = Number(vars[HOPS_VAR] ?? 0) + 1;
    const target = node.data.flowId ? await this.prisma.flow.findFirst({ where: { id: node.data.flowId, tenantId: run.tenantId }, select: { id: true, name: true, isActive: true } }) : null;
    const problem = !target ? 'o fluxo de destino não existe mais (ou não foi escolhido)'
      : !target.isActive ? `o fluxo de destino "${target.name}" está desativado`
        : hops > MAX_FLOW_HOPS ? `${MAX_FLOW_HOPS} saltos seguidos entre fluxos sem resposta do contato (loop?)`
          : null;
    if (problem || !target) {
      const assignee = run.conversation.assigneeId ?? undefined;
      await this.warnTeam(run, `Conectar com outro fluxo: ${problem}. A automação parou e a conversa ${assignee ? 'ficou com o atendente atribuído' : 'foi para a fila'}.`);
      return this.handoff(run.id, `conectar fluxo: ${problem}`.slice(0, 1000), assignee);
    }
    const carried = Object.fromEntries(Object.entries(vars).filter(([k]) => !k.startsWith('_')));
    await this.finish(run.id, 'done', `seguiu para o fluxo "${target.name}"`);
    await this.start(target.id, run.conversationId, undefined, { vars: { ...carried, [HOPS_VAR]: String(hops) } });
  }

  /** Entrega para humano: volta para a fila (ou atribui) e encerra o run. */
  private async handoff(runId: string, reason: string, agentId?: string) {
    const run = await this.prisma.flowRun.findUniqueOrThrow({ where: { id: runId } });
    await this.prisma.conversation.update({ where: { id: run.conversationId }, data: agentId ? { assigneeId: agentId, status: 'in_progress' } : { assigneeId: null, status: 'waiting' } });
    await this.finish(runId, 'done', reason);
  }

  /** Condição: devolve a saída (id do ramo ou Senão). Aceita o formato antigo via `normalizeCondition`. */
  private async evaluate(node: Extract<FlowNode, { type: 'condition' }>, conv: Conversation & { tags: { tagId: string }[] }, ctx: InterpolateCtx) {
    const tenant = once(() => this.tenantSettings.get(conv.tenantId));
    const schedule = once(() => this.schedules.now(conv.tenantId, conv.numberId));
    const env: RuleEnv = {
      ...ctx,
      now: new Date(),
      timezone: async () => (await tenant()).timezone,
      lastMessage: once(async () => {
        const m = await this.prisma.message.findFirst({ where: { conversationId: conv.id, direction: 'in' }, orderBy: { createdAt: 'desc' }, select: { text: true } });
        return m?.text ?? '';
      }),
      hasTag: async (tagId) => {
        if (conv.tags.some((t) => t.tagId === tagId)) return true;
        return !!(await this.prisma.contactTag.findFirst({ where: { contactId: conv.contactId, tagId } }));
      },
      isOpen: async (hours) => {
        // horário próprio na regra (formato antigo): no fuso do cliente. Sem ele, vale o quadro de
        // horários do número da conversa — inclusive a chave "atendimento ativo".
        if (hours) {
          const t = await tenant();
          return isOpenAt({ now: new Date(), timezone: t.timezone, hours: hours.days.map((weekday) => ({ weekday, start: hours.start, end: hours.end })), attendanceActive: t.attendanceActive });
        }
        return (await schedule()).open;
      },
      currentBand: async () => (await schedule()).band.name,
    };
    return pickBranch(normalizeCondition(node.data), env);
  }

  /**
   * Quando o Atraso inteligente vence. 'duration': agora + tempo, empurrado para o horário de
   * atendimento se pedido. 'next_open': próxima abertura (agora, se já estiver aberto). O horário
   * é o quadro do número da conversa (ou o padrão do cliente) — docs/horarios.md.
   */
  private async waitUntil(tenantId: string, numberId: string, node: Extract<FlowNode, { type: 'wait' }>): Promise<Date> {
    if (node.data.mode === 'next_open') return this.schedules.nextOpen(tenantId, numberId, new Date());
    const due = new Date(Date.now() + waitDurationMs(node.data));
    return node.data.businessHours ? this.schedules.nextOpen(tenantId, numberId, due) : due;
  }

  /**
   * Distribuidor. Candidatos: os escolhidos no bloco (ou todos os ativos), sempre filtrados
   * por quem opera o número da conversa — atribuir a quem não enxerga o número esconderia o
   * atendimento. Com departamento no bloco, a conversa entra nele e só quem é do departamento
   * concorre. Devolve false quando ninguém pode receber (saída "Ninguém disponível").
   */
  private async distribute(node: Extract<FlowNode, { type: 'distributor' }>, run: FlowRun & { conversation: Conversation; flow: { name: string } }): Promise<boolean> {
    const conv = run.conversation;
    const departmentId = node.data.departmentId;
    if (departmentId) {
      // departamento excluído/desativado: não distribui para ninguém de fora dele — vai pela
      // saída "Ninguém disponível", com aviso para a equipe
      if (!(await this.conversations.setDepartmentSystem(conv.id, departmentId))) {
        await this.warnTeam(run, 'Distribuidor: o departamento escolhido não existe mais ou está desativado.');
        return false;
      }
    }
    // fila de atendimento ligada (docs/fila-de-atendimento.md): quem decide é ela — por ordem de
    // chegada e respeitando o limite por atendente. O bloco só põe na fila (com o departamento acima).
    const fila = await this.prisma.tenantSettings.findUnique({ where: { tenantId: run.tenantId }, select: { autoDistribute: true } });
    if (node.data.mode === 'queue' || fila?.autoDistribute) {
      await this.conversations.setStatusSystem(conv.id, 'waiting');
      return true;
    }
    // número reservado (docs/18-perfis-de-acesso.md#número-reservado): "sem marcação = todos" não vale para ele
    const reservado = !!(await this.prisma.whatsAppNumber.findUnique({ where: { id: conv.numberId }, select: { reserved: true } }))?.reserved;
    const users = await this.prisma.user.findMany({
      where: {
        tenantId: run.tenantId,
        isActive: true,
        role: { not: 'super_admin' },
        ...(node.data.agentIds?.length && { id: { in: node.data.agentIds } }),
        // sem linha em user_numbers = opera todos os números (no reservado, só o admin da conta)
        OR: [{ numbers: { none: {} }, ...(reservado && { role: 'tenant_admin' as const }) }, { numbers: { some: { numberId: conv.numberId } } }],
        // com departamento: só quem é dele (aqui não vale "sem vínculo = todos": distribuir
        // Vendas para quem nunca foi posto em Vendas é justamente o que o bloco evita)
        ...(departmentId && { departments: { some: { departmentId } } }),
      },
      select: { id: true },
    });
    let ids = users.map((u) => u.id);
    // sem atendentes escolhidos no bloco: vale a lista "quem recebe automaticamente" do número
    // (docs/distribuicao-por-numero.md). Escolhidos no bloco = decisão de quem montou o fluxo
    if (!node.data.agentIds?.length) {
      const lista = await this.conversations.numberReceivers(conv.numberId);
      if (lista) ids = ids.filter((id) => lista.has(id));
    }
    // só quem está com o painel aberto e no turno (presença no Redis — o fluxo roda no worker).
    // Ninguém online = saída "Ninguém disponível"; sem ela ligada, a conversa fica em Aguardando
    if (node.data.onlyOnline) {
      const online = await this.gateway.availableUserIds(run.tenantId);
      ids = ids.filter((id) => online.has(id));
    }
    let chosen: string | undefined;
    if (node.data.mode === 'least_busy') {
      const open = await this.prisma.conversation.groupBy({ by: ['assigneeId'], where: { tenantId: run.tenantId, assigneeId: { in: ids }, status: { not: 'closed' } }, _count: { _all: true } });
      chosen = leastBusy(ids, Object.fromEntries(open.map((o) => [o.assigneeId!, o._count._all])));
    } else {
      const last = await this.prisma.conversationEvent.findFirst({
        where: { tenantId: run.tenantId, type: 'transferred', reason: DISTRIBUTION_REASON, targetId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        select: { targetId: true },
      });
      chosen = nextInRotation(ids, last?.targetId);
    }
    if (!chosen) return false;
    const updated = await this.prisma.conversation.update({ where: { id: conv.id }, data: { assigneeId: chosen, status: conv.status === 'closed' ? 'closed' : 'in_progress' } });
    await this.prisma.conversationEvent.create({ data: { tenantId: run.tenantId, conversationId: conv.id, type: 'transferred', targetId: chosen, fromStatus: conv.status, toStatus: updated.status, reason: DISTRIBUTION_REASON } });
    this.gateway.emitConversation(run.tenantId, updated);
    return true;
  }

  private async send(conversationId: string, text?: string, minGapMs?: number) {
    if (!text) return;
    await this.conversations.sendAsSystem(conversationId, text, undefined, undefined, { minGapMs });
  }

  /** Uma mensagem do Conteúdo. Anexo removido na importação (`_reconfig`) é pulado; áudio não leva legenda. */
  private async sendItem(conversationId: string, it: ContentItem, ctx: InterpolateCtx | null, minGapMs?: number) {
    // ctx nulo = texto já interpolado (mensagens automáticas)
    const text = it.text ? (ctx ? interpolate(it.text, ctx) : it.text) : undefined;
    if (it.kind === 'template') return this.sendTemplateItem(conversationId, it, ctx, minGapMs);
    if (it.kind === 'text') return this.send(conversationId, text, minGapMs);
    if (!it.mediaKey) return;
    const audio = it.kind === 'audio';
    await this.conversations.sendAsSystem(conversationId, audio ? undefined : text || undefined, { key: it.mediaKey, type: it.kind, name: it.mediaName, ...(audio && { voice: it.voice !== false }) }, undefined, { minGapMs });
  }

  /**
   * Item "Template" do Conteúdo (docs/fluxos.md#template). Conversa enviando por número oficial:
   * sai como template, conferido na Meta NESSE número (dispensa a janela de 24h, conta na quota de
   * templates). Conversa em QR Code: não existe template — sai o texto dele (lido no número oficial
   * em que foi escolhido) como mensagem comum, com as mesmas regras de qualquer mensagem do robô.
   * Os valores aceitam {{variáveis}} do fluxo e do contato.
   */
  private async sendTemplateItem(conversationId: string, it: ContentItem, ctx: InterpolateCtx | null, minGapMs?: number) {
    const choice = it.template;
    if (!choice?.name) return;
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { tenantId: true, contactId: true } });
    const canal = await this.conversations.channelNumberOf(conv.tenantId, conversationId);
    const origem = canal.provider === 'meta' ? canal.id : it.templateNumberId;
    if (!origem) throw new Error('Template sem número oficial de origem: escolha o número de novo no bloco Conteúdo.');
    // o número vem do desenho do fluxo (corpo da requisição ao salvar): tem de ser oficial e DESTE cliente
    if (origem !== canal.id && !(await this.prisma.whatsAppNumber.count({ where: { id: origem, tenantId: conv.tenantId, provider: 'meta', deletedAt: null } }))) {
      throw new Error('O número oficial do template não é desta conta: escolha o número de novo no bloco Conteúdo.');
    }
    const definition = await this.numbers.template(origem, choice.name, choice.language);
    // variáveis do fluxo primeiro; as do contato o templateMessage completa
    const fill = (v?: Record<string, string>) => (v && ctx ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, interpolate(String(x ?? ''), ctx)])) : v);
    const valores = { ...choice, header: fill(choice.header), body: fill(choice.body), buttons: fill(choice.buttons) };
    const msg = await this.conversations.templateMessage(conv.tenantId, conv.contactId, definition, valores);
    if (canal.provider === 'meta') {
      await this.conversations.sendAsSystem(conversationId, msg.text, msg.systemMedia, undefined, { template: msg.template, minGapMs });
      return;
    }
    const media = msg.systemMedia;
    await this.conversations.sendAsSystem(conversationId, msg.text, media && { key: media.key, type: media.type, name: media.name }, undefined, { minGapMs });
  }

  /** Pergunta com opções: botões/lista na Meta, lista numerada na Evolution. */
  private async sendMenu(conversationId: string, text: string, options: { id: string; title: string; description?: string }[], listButton?: string) {
    await this.conversations.sendAsSystem(conversationId, text, undefined, { options, listButton });
  }

  /**
   * Algo no fluxo não saiu como desenhado, mas não é motivo para parar o atendimento.
   * A equipe precisa saber: nota interna na conversa (só a equipe vê) + aviso na execução
   * (aparece na lista de execuções do editor). Falhar em silêncio não é opção.
   */
  private async warnTeam(run: FlowRun & { flow: { name: string } }, text: string) {
    this.log.warn(`fluxo ${run.flowId} run ${run.id}: ${text}`);
    await this.prisma.flowRun.update({ where: { id: run.id }, data: { error: `aviso — ${text}`.slice(0, 1000) } });
    await this.conversations.systemNote(run.conversationId, `Fluxo "${run.flow.name}" — ${text}`).catch((err) => {
      this.log.warn(`nota de aviso do fluxo não gravada: ${err instanceof Error ? err.message : err}`);
    });
  }

  private async finish(runId: string, status: 'done' | 'failed' | 'stopped', error?: string) {
    const run = await this.prisma.flowRun.update({ where: { id: runId }, data: { status, endedAt: new Date(), error } });
    await this.markConversation(run.conversationId, null);
  }

  private async markConversation(conversationId: string, runId: string | null) {
    const conv = await this.prisma.conversation.update({ where: { id: conversationId }, data: { activeFlowRunId: runId } });
    this.gateway.emitConversation(conv.tenantId, conv);
  }
}

/**
 * Boas-vindas + resposta da faixa de uma mensagem recebida, numa sequência só: a resposta da
 * faixa entra depois das boas-vindas com pelo menos 1 s de intervalo (ordem de chegada).
 * Variáveis: `{{contact.*}}`, `{{empresa}}`, `{{saudacao}}`, `{{faixa}}`, `{{proxima_abertura}}`.
 */
class AutoReply {
  private items: ContentItem[] = [];
  private ctx?: InterpolateCtx;
  constructor(private readonly engine: FlowEngineService, private readonly conv: Conversation, private readonly now: ScheduleNow) {}

  private async push(items: ContentItem[]) {
    this.ctx ??= await this.engine.autoReplyCtx(this.conv, { faixa: this.now.band.name, proxima_abertura: this.now.nextOpenLabel });
    const ctx = this.ctx;
    items.forEach((it, i) => {
      const delay = i === 0 && this.items.length ? Math.max(1, Number(it.delay) || 0) : it.delay;
      this.items.push({ ...it, text: it.text ? interpolate(it.text, ctx) : it.text, delay });
    });
  }

  async welcome() {
    const w = await this.engine.nextWelcome(this.conv.tenantId);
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
      await this.engine.startBandFlow(r.flowId, this.conv.id);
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
