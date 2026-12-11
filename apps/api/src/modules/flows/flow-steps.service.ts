import { Injectable, Logger } from '@nestjs/common';
import type { Conversation, FlowRun } from '@prisma/client';
import { WEBHOOK_DEFAULT_TIMEOUT_SEC, WEBHOOK_ERROR_HANDLE, WEBHOOK_MAX_TIMEOUT_SEC, normalizeCondition, waitDurationMs, type FlowNode } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { InterpolationService } from '../../common/interpolation/interpolation.service';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { SchedulingService } from '../scheduling/scheduling.service';
import { choose, interpolate, jsonEscape, type InterpolateCtx } from '../../common/interpolation/answer';
import { pickBranch, type RuleEnv } from './conditions';
import { afterAiAnswer } from './ai-turns';
import { onScheduleMiss } from './schedule-misses';
import { AiService } from '../ai/ai.service';
import { SurveyRunnerService } from '../satisfaction/survey-runner.service';
import { TicketsService } from '../tickets/tickets.service';
import { TenantSettingsService } from '../tenants/tenant-settings.service';
import { isOpenAt } from '../tenants/business-hours';
import { SchedulesService } from '../tenants/schedules.service';
import { callWebhook } from './webhook';
import { DISTRIBUTION_REASON, leastBusy, nextInRotation } from './distribution';
import { ConversationLifecycleService } from '../conversations/conversation-lifecycle.service';
import { ConversationAssignmentService } from '../conversations/conversation-assignment.service';
import { FlowOutputService } from './flow-output.service';

/** Memoiza uma busca assíncrona: várias regras pedindo a mesma coisa = uma consulta. */
const once = <T>(fn: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= fn());
};

/**
 * Passos do fluxo que não decidem o próximo nó: IA, agenda, ticket, webhook, condição, espera,
 * distribuição e pesquisa depois do encerramento. Quem segue para o próximo nó é o motor
 * (FlowEngineService); estes só executam e devolvem o resultado (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class FlowStepsService {
  private readonly log = new Logger(FlowStepsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: ConversationAssignmentService,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly gateway: ConversationsGateway,
    private readonly scheduling: SchedulingService,
    private readonly ai: AiService,
    private readonly tenantSettings: TenantSettingsService,
    private readonly schedules: SchedulesService,
    private readonly interpolation: InterpolationService,
    private readonly surveys: SurveyRunnerService,
    private readonly tickets: TicketsService,
    private readonly output: FlowOutputService,
  ) {}

  /**
   * Nó de IA. Devolve a saída a seguir: 'done' (respondeu), o id do rótulo (classificou)
   * ou 'fallback'. **Nunca lança**: se a IA falhar, o fluxo segue pelo fallback e o
   * contato é entregue a um humano em vez de ficar sem resposta.
   */
  async aiStep(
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
        select: { id: true, direction: true, text: true, internal: true, type: true, transcript: true },
      });
      const lidas = await this.ai.autoTranscribe(run.tenantId, run.conversationId, history);
      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: run.tenantId }, select: { name: true } });
      const text = await this.ai.flowAnswer({
        tenantId: run.tenantId,
        conversationId: run.conversationId,
        businessName: tenant.name,
        instructions: interpolate(node.data.instructions, ctx),
        // preço/PIX/horário da empresa podem vir de variáveis ({{pix_chave}}) — docs/variaveis.md
        knowledge: node.data.knowledge ? interpolate(node.data.knowledge, ctx) : node.data.knowledge,
        history: [...history].reverse().map((m) => (lidas.has(m.id) ? { ...m, transcript: lidas.get(m.id)! } : m)),
      });
      await this.output.send(run.conversationId, text);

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
      if (node.data.fallbackText) await this.output.send(run.conversationId, node.data.fallbackText).catch(() => undefined);
      return 'fallback';
    }
  }

  /**
   * Passo do agendamento. Devolve 'wait' (mandou pergunta, espera resposta), 'done' (agendou)
   * ou 'fallback' (não conseguiu / desistiu). O estado fica em vars._sched (JSON).
   */
  async scheduleStep(runId: string, node: Extract<FlowNode, { type: 'schedule' }>, conversationId: string, tenantId: string, vars: Record<string, string>, answer?: string, replyId?: string): Promise<'wait' | 'done' | 'fallback'> {
    type S = { step: 'service' | 'pro' | 'slot' | 'confirm'; serviceId?: string; professionalId?: string; services?: { id: string; name: string }[]; pros?: { id: string; name: string }[]; slots?: { startAt: string; label: string }[]; chosen?: { startAt: string; label: string }; misses?: number };
    const state: S = vars._sched ? JSON.parse(vars._sched) : { step: 'service' };
    const save = async (s: S) => { await this.prisma.flowRun.update({ where: { id: runId }, data: { vars: { ...vars, _sched: JSON.stringify(s) } } }); };
    const send = (t: string) => this.output.send(conversationId, t);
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
        await this.output.sendMenu(conversationId, node.data.intro ?? 'Vamos agendar! Qual serviço você quer?', asOpts(state.services), 'Ver serviços');
        return 'wait';
      } else {
        const c = pick(state.services, answer);
        if (!c) return naoEntendi(() => this.output.sendMenu(conversationId, 'Não entendi. Escolha o serviço:', asOpts(state.services!), 'Ver serviços'));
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
          await this.output.sendMenu(conversationId, 'Com quem você prefere?', asOpts(state.pros), 'Ver profissionais');
          return 'wait';
        }
      } else {
        const c = pick(state.pros, answer);
        if (!c) return naoEntendi(() => this.output.sendMenu(conversationId, 'Escolha o profissional:', asOpts(state.pros!), 'Ver profissionais'));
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
        await this.output.sendMenu(conversationId, 'Estes são os próximos horários livres. Escolha um (ou responda "mais" para ver outros):', [...state.slots.map((s) => ({ id: s.startAt, title: s.label })), { id: '__more', title: 'Ver mais horários' }], 'Ver horários');
        return 'wait';
      }
      if (/^mais$/i.test((answer ?? '').trim())) {
        const last = new Date(state.slots[state.slots.length - 1].startAt);
        const more = await this.scheduling.availability(tenantId, state.professionalId!, state.serviceId!, last, undefined, Math.max(1, node.data.maxSlots || 6));
        if (!more.length) { await send('Não há mais horários nos próximos dias. Escolha um dos anteriores ou responda "cancelar".'); return 'wait'; }
        state.slots = more.map((s) => ({ startAt: s.startAt.toISOString(), label: s.label }));
        await save(state);
        await this.output.sendMenu(conversationId, 'Mais horários:', [...state.slots.map((s) => ({ id: s.startAt, title: s.label })), { id: '__more', title: 'Ver mais horários' }], 'Ver horários');
        return 'wait';
      }
      if (replyId === '__more' || Number(answer) === state.slots.length + 1) return this.scheduleStep(runId, node, conversationId, tenantId, vars, 'mais', undefined);
      const c = choose(state.slots.map((s) => ({ id: s.startAt, title: s.label })), answer ?? '', replyId);
      if (!c) return naoEntendi(() => send('Escolha um dos horários, responda "mais" para outros ou "cancelar".'));
      state.chosen = { startAt: c.id, label: c.title }; state.step = 'confirm'; state.misses = 0;
      const svc = await this.prisma.service.findUniqueOrThrow({ where: { id: state.serviceId! } });
      const pro = await this.prisma.professional.findUniqueOrThrow({ where: { id: state.professionalId! } });
      await save(state);
      await this.output.sendMenu(conversationId, `Confirmar *${svc.name}* com *${pro.name}* em *${c.title}*?`, [{ id: 'yes', title: 'Sim, confirmar' }, { id: 'other', title: 'Outro horário' }]);
      return 'wait';
    }
    // 4) confirmação
    if (state.step === 'confirm') {
      const a = replyId === 'yes' ? '1' : replyId === 'other' ? '2' : (answer ?? '').trim();
      if (a === '2') { state.step = 'slot'; state.slots = undefined; state.chosen = undefined; await save(state); return this.scheduleStep(runId, node, conversationId, tenantId, { ...vars, _sched: JSON.stringify(state) }, undefined); }
      if (a !== '1' && !/^(sim|s|ok|confirmar)$/i.test(a)) {
        return naoEntendi(() => this.output.sendMenu(conversationId, 'Confirma o horário?', [{ id: 'yes', title: 'Sim, confirmar' }, { id: 'other', title: 'Outro horário' }]));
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

  /**
   * Ação "Abrir ticket" (docs/tickets.md#pelo-fluxo). Título, detalhes e campos com as variáveis do
   * fluxo; o número vai para `{{ticket}}` (ou a variável escolhida) para o fluxo responder o protocolo.
   * Nunca para o fluxo: falha (fora do plano, erro) ou campo faltando vira aviso à equipe.
   */
  async createTicket(d: Extract<FlowNode, { type: 'action' }>['data'], run: FlowRun & { flow: { name: string }; conversation: { numberId: string; contact: InterpolateCtx['contact'] & { id: string } } }) {
    const vars = { ...(run.vars as Record<string, string>) };
    const ctx = await this.interpolation.context(run.tenantId, run.conversation.contact, vars, { numberId: run.conversation.numberId });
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
      for (const w of t.warnings) await this.output.warnTeam(run, `Abrir ticket #${t.number}: ${w}.`);
    } catch (err) {
      vars[d.ticketVar || 'ticket'] = '';
      await this.prisma.flowRun.update({ where: { id: run.id }, data: { vars } });
      await this.output.warnTeam(run, `Abrir ticket: não abriu (${err instanceof Error ? err.message : err}). O fluxo seguiu.`);
    }
  }

  /**
   * Ação "Chamar webhook". Corpo vazio = JSON com o contexto da conversa (formato antigo); com
   * corpo, as {{variáveis}} entram com escape de JSON quando o corpo é JSON. Falha (rede, tempo
   * limite, endereço interno, status ≠ 2xx) → saída "Erro" (sem ela, segue pela normal, como
   * antes); a resposta guardada fica vazia.
   */
  async webhook(d: Extract<FlowNode, { type: 'action' }>['data'], run: FlowRun & { conversation: { numberId: string; contact: InterpolateCtx['contact'] & { id: string } } }): Promise<string | undefined> {
    if (!d.url) return undefined; // URL removida na importação: o card mostra "Reconfigurar"
    const vars = { ...(run.vars as Record<string, string>) };
    const ctx = await this.interpolation.context(run.tenantId, run.conversation.contact, vars, { numberId: run.conversation.numberId });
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

  /** Condição: devolve a saída (id do ramo ou Senão). Aceita o formato antigo via `normalizeCondition`. */
  async evaluate(node: Extract<FlowNode, { type: 'condition' }>, conv: Conversation & { tags: { tagId: string }[] }, ctx: InterpolateCtx) {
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
  async waitUntil(tenantId: string, numberId: string, node: Extract<FlowNode, { type: 'wait' }>): Promise<Date> {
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
  async distribute(node: Extract<FlowNode, { type: 'distributor' }>, run: FlowRun & { conversation: Conversation; flow: { name: string } }): Promise<boolean> {
    const conv = run.conversation;
    const departmentId = node.data.departmentId;
    if (departmentId) {
      // departamento excluído/desativado: não distribui para ninguém de fora dele — vai pela
      // saída "Ninguém disponível", com aviso para a equipe
      if (!(await this.assignment.setDepartmentSystem(conv.id, departmentId))) {
        await this.output.warnTeam(run, 'Distribuidor: o departamento escolhido não existe mais ou está desativado.');
        return false;
      }
    }
    // fila de atendimento ligada (docs/fila-de-atendimento.md): quem decide é ela — por ordem de
    // chegada e respeitando o limite por atendente. O bloco só põe na fila (com o departamento acima).
    const fila = await this.prisma.tenantSettings.findUnique({ where: { tenantId: run.tenantId }, select: { autoDistribute: true } });
    if (node.data.mode === 'queue' || fila?.autoDistribute) {
      await this.lifecycle.setStatusSystem(conv.id, 'waiting');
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
      const lista = await this.assignment.numberReceivers(conv.numberId);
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

  /**
   * Pesquisa de satisfação no encerramento pelo fluxo (docs/pesquisa-de-satisfacao.md). Mesmo envio
   * do encerramento pelo painel: a conversa continua encerrada e a resposta não reabre. Não
   * enviou (fora do plano, pesquisa desativada, sem padrão, contato frio) = aviso à equipe, e o
   * fluxo segue — a conversa já está encerrada.
   */
  async surveyAfterClose(run: FlowRun & { flow: { name: string } }, surveyId: string, agentId: string | null) {
    try {
      const survey = await this.surveys.resolve(run.tenantId, surveyId === 'default' ? undefined : surveyId);
      if (!survey) {
        await this.output.warnTeam(run, 'Encerrar conversa: a pesquisa de satisfação não saiu — não há pesquisa padrão ativa (ou o plano não inclui pesquisas).');
        return;
      }
      const r = await this.surveys.sendOnClose(run.tenantId, run.conversationId, survey, agentId);
      const final = r ? await this.prisma.surveyResponse.findUnique({ where: { id: r.id }, select: { status: true, error: true } }) : null;
      if (final?.status === 'failed') await this.output.warnTeam(run, `Encerrar conversa: a pesquisa de satisfação não foi enviada${final.error ? ` (${final.error.slice(0, 160)})` : ''}.`);
    } catch (err) {
      await this.output.warnTeam(run, `Encerrar conversa: a pesquisa de satisfação não saiu (${err instanceof Error ? err.message : err}).`);
    }
  }
}
