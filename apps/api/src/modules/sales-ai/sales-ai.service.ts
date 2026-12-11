import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { canSeeSalesSignal, type SaleCheckView, type SalesAiUsage, type SalesHelp, type SalesHelpTurn, type SalesSignal } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { AiUsageService, aiPeriodOf } from '../ai/ai-usage.service';
import { AiCreditsService } from '../ai/ai-credits';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { UsageService } from '../billing/usage.service';
import { numberFilter } from '../auth/number-scope';
import { departmentWhere } from '../auth/department-scope';
import type { AuthUser } from '../auth/current-user.decorator';
import { CHECK_HISTORY, HELP_HISTORY, SIGNAL_HISTORY, rudeLine, checkSystemPrompt, helpSystemPrompt, helpUserMessage, parseCheck, parseHelp, parseSignal, recentSellerLines, momentSeller, replyStats, salesContext, salesTranscript, signalSystemPrompt, talkRule } from './sales-ai';

export const QUEUE_SALES_AI = 'sales-ai';
/** espera depois da última mensagem (do cliente ou do vendedor): uma rajada ("oi" / "tem dipirona?" / "quanto?") vira uma classificação só */
export const SIGNAL_DEBOUNCE_MS = 20_000;
/** fala do vendedor: só régua e grosseria, sem IA — atualiza rápido */
export const SELLER_DEBOUNCE_MS = 4_000;
/**
 * teto de análises automáticas por conversa no dia (docs/ia-vendas.md#economia): conversa que se
 * arrasta não come a cota da loja; o vendedor ainda pode "Perguntar à IA"
 */
export const MAX_ANALYSES_PER_CONVERSATION_DAY = 12;

const MSG_SELECT = { id: true, direction: true, text: true, type: true, transcript: true, internal: true, authorId: true, createdAt: true } as const;

/**
 * IA de vendas no Atendo (docs/ia-vendas.md): classifica o cliente a cada rajada de mensagens e
 * confere o "comprou" no encerramento. Tudo em fila: nada disso atrasa a mensagem nem o encerramento.
 */
@Injectable()
export class SalesAiService {
  private readonly log = new Logger(SalesAiService.name);
  /** o recurso está no plano e há IA? A pergunta vem a cada mensagem recebida: 60 s de cache */
  private readonly ligado = new Map<string, { at: number; on: boolean }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly usage: UsageService,
    private readonly aiUsage: AiUsageService,
    private readonly credits: AiCreditsService,
    private readonly gateway: ConversationsGateway,
    @InjectQueue(QUEUE_SALES_AI) private readonly queue: Queue,
  ) {}

  /** Áudios viram texto antes de a IA ler (docs/transcricao-de-audio.md#transcrição-automática-para-a-ia). */
  private async withAudioText<M extends { id: string; type: string; transcript: string | null; internal: boolean }>(tenantId: string, conversationId: string, msgs: M[]): Promise<M[]> {
    const lidas = await this.ai.autoTranscribe(tenantId, conversationId, msgs);
    return lidas.size ? msgs.map((m) => (lidas.has(m.id) ? { ...m, transcript: lidas.get(m.id)! } : m)) : msgs;
  }

  async enabledFor(tenantId: string): Promise<boolean> {
    const c = this.ligado.get(tenantId);
    if (c && Date.now() - c.at < 60_000) return c.on;
    const plan = await this.usage.limits(tenantId);
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { salesAiOn: true } });
    const on = !!t?.salesAiOn && !!plan?.limits.features?.includes('sales_ai') && (await this.ai.available(tenantId));
    this.ligado.set(tenantId, { at: Date.now(), on });
    return on;
  }

  // ---------- ligar e desligar (docs/ia-vendas.md#ligar-e-desligar) ----------

  async settings(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { salesAiOn: true } });
    return { on: t.salesAiOn };
  }

  /** Empresa que não vende pelo chat (só atendimento): desliga a análise, a faixa e a conferência. */
  async setOn(tenantId: string, on: boolean) {
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { salesAiOn: on } });
    this.ligado.delete(tenantId);
    return this.settings(tenantId);
  }

  /**
   * "Não é venda": a IA para de analisar este contato (agora e nas próximas conversas) e a análise
   * que já existia some da lista e do chat. Religar volta a analisar na próxima mensagem dele.
   */
  async setContactOff(u: AuthUser, conversationId: string, off: boolean) {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId: u.tenantId }, select: { contactId: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    await this.prisma.contact.update({ where: { id: conv.contactId }, data: { salesAiOff: off } });
    if (off) {
      await this.prisma.conversationSalesSignal.deleteMany({ where: { tenantId: u.tenantId, conversation: { contactId: conv.contactId } } });
      this.gateway.emitSalesSignal(u.tenantId, conversationId, false);
    }
    return { contactOff: off };
  }

  /** Mensagem do cliente: (re)agenda a análise completa. Mensagens seguidas empurram a mesma rodada. */
  async queueSignal(tenantId: string, conversationId: string) {
    if (!(await this.enabledFor(tenantId))) return;
    await this.queue.add('signal', { conversationId, tenantId }, {
      delay: SIGNAL_DEBOUNCE_MS,
      deduplication: { id: `signal:${conversationId}`, ttl: SIGNAL_DEBOUNCE_MS, extend: true, replace: true },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    // a faixa mostra "Analisando…" na hora: o vendedor sabe que a IA está olhando
    this.gateway.emitSalesSignal(tenantId, conversationId, true);
  }

  /**
   * Fala do vendedor (docs/ia-vendas.md#economia): SEM IA — régua de quanto fala, maior espera e
   * grosseria evidente. A análise completa (tom sutil, próximo passo) roda quando o cliente responder.
   */
  async queueSeller(tenantId: string, conversationId: string) {
    if (!(await this.enabledFor(tenantId))) return;
    await this.queue.add('seller', { conversationId, tenantId }, {
      delay: SELLER_DEBOUNCE_MS,
      deduplication: { id: `seller:${conversationId}`, ttl: SELLER_DEBOUNCE_MS, extend: true, replace: true },
      removeOnComplete: true,
      removeOnFail: 50,
    });
  }

  async seller(conversationId: string) {
    const atual = await this.prisma.conversationSalesSignal.findUnique({ where: { conversationId }, select: { details: true } });
    // sem análise ainda (o cliente nem foi lido): nada a atualizar
    if (!atual) return;
    const msgs = (await this.prisma.message.findMany({ where: { conversationId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: SIGNAL_HISTORY, select: MSG_SELECT }))
      .reverse().map((m) => ({ ...m, direction: m.direction as 'in' | 'out' }));
    const regua = talkRule(msgs);
    const grosseria = rudeLine(msgs);
    const antes = details(atual.details);
    const depois: SalesSignalDetails = {
      ...antes,
      slowestReplyMin: replyStats(msgs, new Date()).slowestReplyMin,
      sellerTalk: regua?.talk ?? null,
      sellerTalkWhy: regua?.why ?? null,
      // o vendedor agiu: a mensagem pronta de antes já não vale (a vez agora é do cliente)
      suggestedReply: null,
      tip: null,
      ...(grosseria
        ? { sellerTone: 'rude', sellerNote: `Você escreveu "${grosseria}": soa grosseiro e afasta o cliente. Retome com calma e uma pergunta simples.` }
        // a grosseria que só a regra tinha visto saiu das falas recentes: o tom volta a ser avaliado
        : antes.sellerTone === 'rude' ? { sellerTone: null, sellerNote: null } : {}),
    };
    await this.prisma.conversationSalesSignal.update({ where: { conversationId }, data: { details: depois } });
  }

  /** Análise terminou (gravou, não mudou nada ou falhou): a tela busca de novo e tira o "Analisando…". */
  signalDone(tenantId: string, conversationId: string) {
    this.gateway.emitSalesSignal(tenantId, conversationId, false);
  }

  /** Encerrou como "comprou": confere em seguida (alguns segundos, para o encerramento terminar de gravar). */
  async queueCheck(tenantId: string, conversationId: string) {
    if (!(await this.enabledFor(tenantId))) return;
    await this.queue.add('check', { conversationId }, { delay: 5_000, attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: true, removeOnFail: 50 });
  }

  // ---------- jobs ----------

  async signal(conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        tenantId: true, status: true, awaitingSince: true,
        tenant: { select: { name: true } },
        contact: { select: { isGroup: true, salesAiOff: true } },
        salesSignal: { select: { lastMessageId: true } },
        messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: SIGNAL_HISTORY, select: MSG_SELECT },
        budgets: { orderBy: { createdAt: 'desc' }, take: 3, select: { status: true, totalValue: true, createdAt: true } },
      },
    });
    if (!conv || conv.status === 'closed' || conv.contact.isGroup || conv.contact.salesAiOff) return;
    const ultima = conv.messages[0];
    // sem mensagem nova desde a última leitura: não chama (nem cobra) a IA de novo
    if (!ultima || conv.salesSignal?.lastMessageId === ultima.id) return;
    let msgs = [...conv.messages].reverse();
    if (!msgs.some((m) => m.direction === 'in')) return;
    if (!(await this.enabledFor(conv.tenantId))) return;
    msgs = await this.withAudioText(conv.tenantId, conversationId, msgs);
    const transcript = salesTranscript(msgs.map((m) => ({ ...m, direction: m.direction as 'in' | 'out' })), SIGNAL_HISTORY);
    if (!transcript) return;
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    // tenantId + occurredAt usa o índice do ledger; só as linhas de hoje da loja
    const feitas = await this.prisma.aiUsage.count({ where: { tenantId: conv.tenantId, occurredAt: { gte: hoje }, conversationId, kind: 'sales_signal', error: null } });
    if (feitas >= MAX_ANALYSES_PER_CONVERSATION_DAY) return;

    const agora = new Date();
    const lidas = msgs.map((m) => ({ ...m, direction: m.direction as 'in' | 'out' }));
    const stats = replyStats(lidas, agora);
    // o "agora" do vendedor: tom pela IA nas últimas falas, termômetro pela régua (sem IA)
    const recentes = recentSellerLines(lidas);
    const regua = talkRule(lidas);
    const contexto = salesContext({ awaitingSince: conv.awaitingSince, now: agora, stats, budgets: conv.budgets.map((b) => ({ status: b.status, totalValue: Number(b.totalValue), createdAt: b.createdAt })) });
    const out = await this.ai.run({
      tenantId: conv.tenantId,
      kind: 'sales_signal',
      conversationId,
      system: signalSystemPrompt(conv.tenant.name),
      messages: [{ role: 'user', content: `<situacao>\n${contexto}\n</situacao>\n\n<conversa>\n${transcript}\n</conversa>${recentes ? `\n\n<falas_recentes_do_vendedor>\n${recentes}\n</falas_recentes_do_vendedor>` : ''}\n\nClassifique o cliente, avalie o vendedor e diga a próxima ação.` }],
      maxTokens: 500,
      temperature: 0,
    }, { background: true });
    const s = parseSignal(out);
    if (!s) {
      this.log.warn(`classificação inválida da IA (conversa ${conversationId}): ${out.slice(0, 200)}`);
      return;
    }
    const medidas = {
      slowestReplyMin: stats.slowestReplyMin, sellerTalk: regua?.talk ?? null, sellerTalkWhy: regua?.why ?? null,
      // vendedor ainda não falou: não há o que avaliar (a IA às vezes inventa nota mesmo assim)
      ...(recentes ? (momentSeller(s, lidas) as Pick<typeof s, 'sellerTone' | 'sellerNote'>) : { sellerTone: null, sellerNote: null }),
    };
    const { intent, temperature, stage, ...resto } = s;
    const dados = { intent, temperature, stage, details: { ...resto, ...medidas } satisfies SalesSignalDetails, lastMessageId: ultima.id };
    await this.prisma.conversationSalesSignal.upsert({
      where: { conversationId },
      create: { conversationId, tenantId: conv.tenantId, ...dados },
      update: dados,
    });
  }

  /**
   * "Pedir ajuda à IA" (docs/ia-vendas.md#pedir-ajuda): o vendedor travou e pede o que fazer agora.
   * Pedido da pessoa: conta como interação de IA (como o "Sugerir resposta").
   */
  async help(u: AuthUser, conversationId: string, question?: string, history?: SalesHelpTurn[]): Promise<SalesHelp> {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId: u.tenantId },
      select: {
        awaitingSince: true,
        tenant: { select: { name: true } },
        salesSignal: true,
        messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: HELP_HISTORY, select: MSG_SELECT },
        budgets: { orderBy: { createdAt: 'desc' }, take: 3, select: { status: true, totalValue: true, createdAt: true } },
      },
    });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    const msgs = await this.withAudioText(u.tenantId, conversationId, [...conv.messages].reverse().map((m) => ({ ...m, direction: m.direction as 'in' | 'out' })));
    const transcript = salesTranscript(msgs, HELP_HISTORY);
    if (!transcript) throw new BadRequestException('A conversa ainda não tem mensagens para a IA ler.');
    const agora = new Date();
    const contexto = salesContext({ awaitingSince: conv.awaitingSince, now: agora, stats: replyStats(msgs, agora), budgets: conv.budgets.map((b) => ({ status: b.status, totalValue: Number(b.totalValue), createdAt: b.createdAt })) });
    const sig = conv.salesSignal ? view(conv.salesSignal) : null;
    const leitura = sig ? `\nLeitura atual do cliente: ${sig.temperature}, ${sig.intent}${sig.stage ? `, etapa ${sig.stage}` : ''}${sig.objection ? `, objeção ${sig.objection}` : ''}${sig.profile ? `, perfil ${sig.profile}` : ''}.` : '';
    const out = await this.ai.run({
      tenantId: u.tenantId,
      kind: 'sales_help',
      conversationId,
      userId: u.id,
      system: helpSystemPrompt(conv.tenant.name, u.name),
      messages: [{ role: 'user', content: helpUserMessage({ contexto: contexto + leitura, transcript, history, question }) }],
      maxTokens: 600,
      temperature: 0.3,
    });
    const h = parseHelp(out);
    if (!h) throw new BadRequestException('A IA não conseguiu responder agora. Tente de novo.');
    return h;
  }

  /**
   * Consumo de IA do mês (docs/ia-vendas.md#consumo): interações do plano (o "Pedir ajuda" gasta
   * delas) para todos; custo, teto e o gasto da IA de vendas por tipo só para quem acompanha a equipe.
   */
  async usageOf(u: AuthUser): Promise<SalesAiUsage> {
    const period = aiPeriodOf();
    const [plan, used, analises, carteira] = await Promise.all([
      this.usage.limits(u.tenantId), this.aiUsage.current(u.tenantId, period), this.aiUsage.salesAnalyses(u.tenantId, period), this.credits.wallet(u.tenantId),
    ]);
    const incluidas = plan?.limits.includedSalesAnalysesMonth ?? 0;
    const base: SalesAiUsage = {
      period,
      interactions: {
        used: used.interactions,
        included: plan?.limits.includedAiInteractionsMonth ?? 0,
        // excedente de IA na fatura não existe mais: passou, só com saldo (ai-quota.ts)
        overageAllowed: false,
      },
      analyses: { used: analises, included: incluidas, paused: analises >= incluidas && carteira.balanceBrl <= 0 },
    };
    if (!this.ehGestor(u)) return base;
    const resumo = await this.aiUsage.summary(u.tenantId, period);
    const sinal = resumo.byKind.find((x) => x.kind === 'sales_signal');
    const media = sinal?.count ? sinal.costBrl / sinal.count : null;
    const markup = await this.credits.markupPct();
    const tipo = (k: string) => {
      const r = resumo.byKind.find((x) => x.kind === k);
      return { count: r?.count ?? 0, tokens: (r?.tokensIn ?? 0) + (r?.tokensOut ?? 0), costBrl: r?.costBrl ?? 0 };
    };
    return {
      ...base,
      costBrl: used.costBrl,
      costCapBrl: plan?.limits.aiMonthlyCostCap ?? 0,
      creditBalanceBrl: carteira.balanceBrl,
      // saldo paga custo × (1 + margem): quantas análises ele ainda cobre, pela média do mês
      analysesWithCredit: media ? Math.floor(carteira.balanceBrl / (media * (1 + Math.max(0, markup) / 100))) : undefined,
      avgAnalysisCostBrl: media,
      sales: { signal: tipo('sales_signal'), check: tipo('sale_check'), help: tipo('sales_help') },
    };
  }

  /**
   * Confere o último encerramento "comprou" da conversa. Orçamento pago neste atendimento confirma
   * sem IA; senão a IA lê as mensagens do atendimento (desde o encerramento anterior).
   */
  async check(conversationId: string) {
    const ev = await this.prisma.conversationEvent.findFirst({
      where: { conversationId, type: 'closed', outcome: 'won' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, tenantId: true, actorId: true, createdAt: true, outcomeValue: true },
    });
    if (!ev) return;
    if (await this.prisma.saleCheck.findUnique({ where: { closeEventId: ev.id }, select: { id: true } })) return;
    if (!(await this.enabledFor(ev.tenantId))) return;
    // contato marcado "Não é venda": nada a conferir
    if ((await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { contact: { select: { salesAiOff: true } } } }))?.contact.salesAiOff) return;
    // humano encerrou: o fluxo que encerra como venda não é o vendedor dizendo que vendeu
    if (!ev.actorId) return;

    const anterior = await this.prisma.conversationEvent.findFirst({
      where: { conversationId, type: 'closed', createdAt: { lt: ev.createdAt } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const desde = anterior?.createdAt ?? new Date(0);
    const base = { tenantId: ev.tenantId, conversationId, closeEventId: ev.id, sellerId: ev.actorId, closedAt: ev.createdAt, value: ev.outcomeValue };

    const pago = await this.prisma.budget.findFirst({
      where: { conversationId, status: 'PAID', OR: [{ closeEventId: ev.id }, { paidAt: { gte: desde, lte: ev.createdAt } }] },
      select: { totalValue: true },
    });
    if (pago) {
      await this.salvar({ ...base, verdict: 'confirmed', source: 'budget', reason: `Orçamento de R$ ${Number(pago.totalValue).toFixed(2).replace('.', ',')} pago neste atendimento.`, evidence: null });
      return;
    }

    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        tenant: { select: { name: true } },
        messages: { where: { deletedAt: null, createdAt: { gt: desde, lte: ev.createdAt } }, orderBy: { createdAt: 'desc' }, take: CHECK_HISTORY, select: MSG_SELECT },
      },
    });
    if (!conv) return;
    const lidas = await this.withAudioText(ev.tenantId, conversationId, [...conv.messages].reverse());
    const transcript = salesTranscript(lidas.map((m) => ({ ...m, direction: m.direction as 'in' | 'out' })), CHECK_HISTORY);
    if (!transcript) {
      await this.salvar({ ...base, verdict: 'doubtful', source: 'ai', reason: 'O atendimento não tem conversa escrita para confirmar a compra.', evidence: null });
      return;
    }
    const out = await this.ai.run({
      tenantId: ev.tenantId,
      kind: 'sale_check',
      conversationId,
      system: checkSystemPrompt(conv.tenant.name),
      messages: [{ role: 'user', content: `<conversa>\n${transcript}\n</conversa>\n\nO vendedor encerrou como COMPROU. Houve compra?` }],
      maxTokens: 300,
      temperature: 0,
    }, { background: true });
    const c = parseCheck(out);
    if (!c) throw new Error(`conferência inválida da IA: ${out.slice(0, 200)}`);
    await this.salvar({ ...base, ...c, source: 'ai' });
  }

  private async salvar(data: Prisma.SaleCheckUncheckedCreateInput) {
    // dois jobs do mesmo encerramento: o segundo esbarra no único de closeEventId e para
    await this.prisma.saleCheck.create({ data }).catch((err) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return;
      throw err;
    });
  }

  // ---------- leitura (tela) ----------

  /** Escopo da pessoa: números e departamentos que ela enxerga. */
  private escopo(u: AuthUser): Prisma.ConversationWhereInput {
    const nums = numberFilter(u);
    const dept = departmentWhere(u);
    return { ...(nums && { numberId: nums }), ...(dept && { AND: [dept] }) };
  }

  private ehGestor(u: AuthUser) {
    return canSeeSalesSignal(u, null);
  }

  /** Classificação das conversas abertas que a pessoa pode ver (as dela; gestor: as da equipe dentro do alcance). */
  async signals(u: AuthUser): Promise<SalesSignal[]> {
    if (!(await this.settings(u.tenantId)).on) return [];
    const rows = await this.prisma.conversationSalesSignal.findMany({
      where: {
        tenantId: u.tenantId,
        conversation: { status: { not: 'closed' }, contact: { salesAiOff: false }, ...(this.ehGestor(u) ? this.escopo(u) : { assigneeId: u.id }) },
      },
      take: 1000,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(view);
  }

  /** Uma conversa (o guard de escopo já passou): classificação e conferências, se a pessoa pode ver. */
  async conversation(u: AuthUser, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId: u.tenantId },
      select: { assigneeId: true, salesSignal: true, saleChecks: { orderBy: { createdAt: 'desc' }, take: 5 }, contact: { select: { salesAiOff: true } }, tenant: { select: { salesAiOn: true } } },
    });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    // desligada na empresa: a faixa some por inteiro
    if (!conv.tenant.salesAiOn) return { off: true, contactOff: false, signal: null, checks: [] };
    const gestor = this.ehGestor(u);
    const signal = conv.salesSignal && !conv.contact.salesAiOff && canSeeSalesSignal(u, conv.assigneeId) ? view(conv.salesSignal) : null;
    const checks = conv.saleChecks.filter((c) => gestor || c.sellerId === u.id);
    return { off: false, contactOff: conv.contact.salesAiOff, signal, checks: await this.checkViews(checks) };
  }

  /** Conferências para o gestor: por padrão, as divergentes ainda não revisadas. */
  async checks(u: AuthUser, q: { status?: 'pending' | 'reviewed' | 'all'; take?: number }) {
    if (!this.ehGestor(u)) throw new ForbiddenException('Só quem acompanha a equipe vê as conferências.');
    const status = q.status ?? 'pending';
    const rows = await this.prisma.saleCheck.findMany({
      where: {
        tenantId: u.tenantId,
        ...(status === 'pending' && { verdict: { in: ['doubtful', 'no_purchase'] }, reviewedAt: null }),
        ...(status === 'reviewed' && { reviewedAt: { not: null } }),
        conversation: this.escopo(u),
      },
      orderBy: { closedAt: 'desc' },
      take: Math.min(q.take ?? 100, 300),
    });
    return this.checkViews(rows);
  }

  async review(u: AuthUser, id: string, dto: { decision: 'confirmed' | 'rejected'; note?: string }) {
    if (!this.ehGestor(u)) throw new ForbiddenException('Só quem acompanha a equipe revisa as conferências.');
    const c = await this.prisma.saleCheck.findFirst({ where: { id, tenantId: u.tenantId, conversation: this.escopo(u) }, select: { id: true } });
    if (!c) throw new NotFoundException('Conferência não encontrada');
    await this.prisma.saleCheck.update({ where: { id }, data: { reviewedById: u.id, reviewedAt: new Date(), reviewDecision: dto.decision, reviewNote: dto.note?.trim().slice(0, 500) || null } });
    const [v] = await this.checkViews([await this.prisma.saleCheck.findUniqueOrThrow({ where: { id } })]);
    return v;
  }

  /** Resumo para o gestor: quantas vendas declaradas, confirmadas e divergentes no período. */
  async summary(u: AuthUser, days = 30) {
    if (!this.ehGestor(u)) throw new ForbiddenException('Só quem acompanha a equipe vê o resumo.');
    const desde = new Date(Date.now() - Math.min(Math.max(days, 1), 365) * 86_400_000);
    const rows = await this.prisma.saleCheck.groupBy({
      by: ['verdict'],
      where: { tenantId: u.tenantId, closedAt: { gte: desde }, conversation: this.escopo(u) },
      _count: { _all: true },
    });
    const pendentes = await this.prisma.saleCheck.count({ where: { tenantId: u.tenantId, verdict: { in: ['doubtful', 'no_purchase'] }, reviewedAt: null, conversation: this.escopo(u) } });
    const n = (v: string) => rows.find((r) => r.verdict === v)?._count._all ?? 0;
    return { days, confirmed: n('confirmed'), doubtful: n('doubtful'), noPurchase: n('no_purchase'), pending: pendentes };
  }

  private async checkViews(rows: Prisma.SaleCheckGetPayload<object>[]): Promise<SaleCheckView[]> {
    if (!rows.length) return [];
    const userIds = [...new Set(rows.flatMap((r) => [r.sellerId, r.reviewedById]).filter((x): x is string => !!x))];
    const convIds = [...new Set(rows.map((r) => r.conversationId))];
    const [users, convs] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
      this.prisma.conversation.findMany({ where: { id: { in: convIds } }, select: { id: true, contact: { select: { name: true, phone: true } } } }),
    ]);
    const nome = new Map(users.map((x) => [x.id, x.name]));
    const contato = new Map(convs.map((c) => [c.id, c.contact.name ?? c.contact.phone]));
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      contactName: contato.get(r.conversationId) ?? null,
      sellerId: r.sellerId,
      sellerName: r.sellerId ? nome.get(r.sellerId) ?? null : null,
      closedAt: r.closedAt.toISOString(),
      value: r.value === null ? null : Number(r.value),
      verdict: r.verdict as SaleCheckView['verdict'],
      source: r.source as SaleCheckView['source'],
      reason: r.reason,
      evidence: r.evidence,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewedByName: r.reviewedById ? nome.get(r.reviewedById) ?? null : null,
      reviewDecision: (r.reviewDecision as SaleCheckView['reviewDecision']) ?? null,
      reviewNote: r.reviewNote,
    }));
  }
}

type SignalRow = Prisma.ConversationSalesSignalGetPayload<object>;

/**
 * O que fica em `conversation_sales_signals.details` (JSON). Tudo opcional: análise gravada antes de
 * um campo existir simplesmente não o tem. Campo novo entra aqui e no `view`, sem migration.
 */
export type SalesSignalDetails = {
  reason?: string;
  tip?: string | null;
  objection?: string | null;
  profile?: string | null;
  sellerTone?: string | null;
  sellerTalk?: string | null;
  sellerTalkWhy?: string | null;
  sellerNote?: string | null;
  suggestedReply?: string | null;
  slowestReplyMin?: number | null;
};

function details(v: Prisma.JsonValue): SalesSignalDetails {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as SalesSignalDetails) : {};
}

function view(r: SignalRow): SalesSignal {
  const d = details(r.details);
  return {
    conversationId: r.conversationId,
    intent: r.intent as SalesSignal['intent'],
    temperature: r.temperature as SalesSignal['temperature'],
    objection: (d.objection ?? null) as SalesSignal['objection'],
    profile: (d.profile ?? null) as SalesSignal['profile'],
    reason: d.reason ?? '',
    tip: d.tip ?? null,
    stage: r.stage as SalesSignal['stage'],
    sellerTone: (d.sellerTone ?? null) as SalesSignal['sellerTone'],
    sellerTalk: (d.sellerTalk ?? null) as SalesSignal['sellerTalk'],
    sellerNote: d.sellerNote ?? null,
    sellerTalkWhy: d.sellerTalkWhy ?? null,
    suggestedReply: d.suggestedReply ?? null,
    slowestReplyMin: d.slowestReplyMin ?? null,
    updatedAt: r.updatedAt.toISOString(),
  };
}
