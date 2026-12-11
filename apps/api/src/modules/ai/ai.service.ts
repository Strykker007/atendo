import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, type AiTaskKind } from '@prisma/client';
import { PLAN_FEATURE_LABEL, type PlanFeature, type RewriteTone } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { StorageService } from '../../common/storage/storage.service';
import { AppLogger } from '../../common/observability/app-logger';
import { UsageService } from '../billing/usage.service';
import { AiProviderRegistry } from './ai-provider.registry';
import { AiUsageService } from './ai-usage.service';
import { AiOwnKeyService, type OwnKey } from './ai-own-key';
import { AiCreditsService } from './ai-credits';
import { AiBusyError } from './ai-busy';
import { decideCanUseAi, decideSalesAnalysis, decideWithCredit, platformBudgetStatus } from './ai-quota';
import { HISTORY_LIMIT, answerSystemPrompt, classifySystemPrompt, rewriteSystemPrompt, suggestSystemPrompt, summarySystemPrompt, toMessages, toTranscript, transcriptMessage } from './prompts';
import type { AiMessage, AiProvider } from './ai.types';
import { TRANSCRIBE_MAX_BYTES, transcribeAudio, transcribeCostUsd, transcribeOn, type TranscriptWords } from './providers/transcribe';
import { env } from '../../config/env';

export interface RunInput {
  tenantId: string;
  kind: AiTaskKind;
  system: string;
  /** ver `AiRequest.cachePrefixChars` */
  cachePrefixChars?: number;
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  conversationId?: string;
  userId?: string;
}

/** áudios sem texto transcritos por leitura da IA (os mais recentes) */
export const AUTO_TRANSCRIBE_MAX = 3;
const AUTO_TRANSCRIBE_MEDIA_WAIT_MS = 10_000;
/** fotos do cliente descritas por leitura da IA (as mais recentes) — docs/agente-ia.md#fotos-do-cliente */
export const AUTO_VISION_MAX = 2;
/** acima disso a foto não vai ao modelo (custo e limite dos fornecedores) */
const VISION_MAX_BYTES = 5 * 1024 * 1024;
const VISION_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VISION_SYSTEM = [
  'Você descreve, para um atendente de loja, a foto que o cliente mandou no WhatsApp.',
  'Em até 3 frases, objetivo: o que aparece (produto, marca, modelo, embalagem, receita, documento, defeito, lugar), cores e textos legíveis importantes (nome de remédio, dosagem, preço, código).',
  'Não identifique pessoas pelo rosto nem descreva características físicas delas. Não invente o que não dá para ver; se a foto estiver ruim, diga isso.',
  'Responda só a descrição, sem comentários.',
].join('\n');
const AUTO_TRANSCRIBE_PEER_WAIT_MS = 30_000;

/** Tenta `fn` a cada segundo até devolver algo diferente de null ou o prazo acabar. */
async function pollUntil<T>(fn: () => Promise<T | null>, ms: number): Promise<T | null> {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== null) return v;
    if (Date.now() >= fim) return null;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

@Injectable()
export class AiService {
  private readonly log = new AppLogger(AiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AiProviderRegistry,
    private readonly aiUsage: AiUsageService,
    private readonly usage: UsageService,
    private readonly ownKeys: AiOwnKeyService,
    private readonly credits: AiCreditsService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  /** IA utilizável por este tenant: a da plataforma ou a chave própria dele. */
  async available(tenantId: string) {
    return this.registry.configured || !!(await this.ownKeys.resolve(tenantId));
  }

  /** Feature do plano — o guard cobre os endpoints; o motor de fluxos chama isto na mão. */
  async assertFeature(tenantId: string, feature: PlanFeature) {
    const plan = await this.usage.limits(tenantId);
    if (!plan?.limits.features?.includes(feature)) {
      throw new ForbiddenException(`"${PLAN_FEATURE_LABEL[feature]}" não está incluído no seu plano.`);
    }
  }

  /**
   * Chamada ao modelo com quota, teto de gasto e ledger. **Todo** uso de IA passa por aqui —
   * é o equivalente ao `UsageService.record` das mensagens.
   */
  async run(input: RunInput, opts: { background?: boolean } = {}): Promise<string> {
    if (!input.messages.length) throw new BadRequestException('Não há mensagens suficientes para a IA trabalhar.');

    const plan = await this.usage.limits(input.tenantId);
    // chave do próprio cliente (ai_own_key): roda na conta dele — fora da cota, do teto e do
    // orçamento da plataforma; só a assinatura precisa estar ativa
    const own = await this.ownKeys.resolve(input.tenantId, plan?.limits.features ?? []);
    if (own) {
      if (!plan) throw new ForbiddenException('Sem assinatura ativa');
      if (plan.status === 'suspended' || plan.status === 'canceled') throw new ForbiddenException('Assinatura suspensa');
      try {
        return await this.call(input, this.registry.of(own.provider), own.model, { own });
      } catch (err) {
        // o grátis da chave própria (Gemini) acabou no dia: segue pela IA da plataforma pagando
        // com o saldo de IA, se o cliente deixou ligado (docs/15-ia.md#saldo-de-ia)
        if (!(err instanceof AiBusyError && err.daily) || !this.registry.configured) throw err;
        const w = await this.credits.wallet(input.tenantId);
        if (!w.autoUseOnFreeLimit || w.balanceBrl <= 0) throw err;
        this.log.log(`tenant ${input.tenantId}: chave própria no limite do dia, usando o saldo de IA (${input.kind})`);
        return this.platform(input, plan);
      }
    }
    return opts.background ? this.platformBackground(input, plan) : this.platform(input, plan);
  }

  /**
   * IA de segundo plano (IA de vendas, docs/ia-vendas.md): roda sozinha a cada mensagem, então não
   * gasta as interações do plano nem o saldo de IA — o recurso é cobrado à parte. Continua presa ao
   * orçamento da plataforma e ao teto de custo do mês do cliente (`aiMonthlyCostCap`).
   */
  private async platformBackground(input: RunInput, plan: Awaited<ReturnType<UsageService['limits']>>) {
    if (!plan) throw new ForbiddenException('Sem assinatura ativa');
    if (plan.status === 'suspended' || plan.status === 'canceled') throw new ForbiddenException('Assinatura suspensa');
    const [used, platformSpent] = await Promise.all([this.aiUsage.current(input.tenantId), this.aiUsage.platformCost()]);
    if (platformBudgetStatus(platformSpent, env.AI_PLATFORM_BUDGET_BRL).blocked) throw new ServiceUnavailableException('IA temporariamente indisponível.');
    // análise da IA de vendas: incluídas no plano → saldo de IA → pausa (docs/ia-vendas.md#cota-e-saldo)
    let creditMarkupPct: number | undefined;
    if (input.kind === 'sales_signal') {
      const usadas = await this.aiUsage.salesAnalyses(input.tenantId);
      const base = decideSalesAnalysis(plan, usadas, 0);
      const d = base.ok ? base : decideSalesAnalysis(plan, usadas, (await this.credits.wallet(input.tenantId)).balanceBrl);
      if (!d.ok) throw new ForbiddenException(d.reason);
      // pago com saldo: o cliente comprou, passa por cima do teto de gasto (como no copiloto)
      if (d.credit) creditMarkupPct = await this.credits.markupPct();
    }
    const cap = plan.limits.aiMonthlyCostCap ?? 0;
    if (creditMarkupPct === undefined && cap > 0 && used.costBrl >= cap) throw new ForbiddenException('Teto de gasto com IA do mês atingido.');
    const provider = this.registry.get();
    return this.call(input, provider, env.AI_SALES_MODEL || env.AI_MODEL || provider.defaultModel, { creditMarkupPct });
  }

  /** IA da plataforma: incluído no plano → saldo de IA → excedente → bloqueia. */
  private async platform(input: RunInput, plan: Awaited<ReturnType<UsageService['limits']>>) {
    const provider = this.registry.get();
    const { creditMarkupPct } = await this.platformGate(input.tenantId, plan);
    return this.call(input, provider, env.AI_MODEL || provider.defaultModel, { creditMarkupPct });
  }

  /** Orçamento da plataforma e quota do tenant (com o saldo de IA). Lança quando não pode. */
  private async platformGate(tenantId: string, plan: Awaited<ReturnType<UsageService['limits']>>) {
    const [used, platformSpent] = await Promise.all([this.aiUsage.current(tenantId), this.aiUsage.platformCost()]);
    // orçamento da plataforma antes da quota do tenant: protege o crédito da conta do fornecedor
    if (platformBudgetStatus(platformSpent, env.AI_PLATFORM_BUDGET_BRL).blocked) {
      throw new ServiceUnavailableException('IA temporariamente indisponível. Tente novamente mais tarde.');
    }
    const base = decideCanUseAi(plan, used);
    // só lê a carteira quando o incluído do plano não cobre
    const balance = base.ok && !base.overage ? 0 : (await this.credits.wallet(tenantId)).balanceBrl;
    const decision = decideWithCredit(plan, used, balance);
    if (!decision.ok) throw new ForbiddenException(decision.reason);
    return { creditMarkupPct: decision.credit ? await this.credits.markupPct() : undefined };
  }

  // ---------- transcrição de áudio (docs/transcricao-de-audio.md) ----------

  /**
   * Transcreve um áudio da conversa a pedido do atendente. Sempre pela chave de transcrição da
   * plataforma (`AI_TRANSCRIBE_*`), contando na quota de IA do plano como uma interação. O texto
   * fica na mensagem: pedir de novo (ou outro atendente abrir) não cobra outra vez.
   */
  async transcribe(tenantId: string, conversationId: string, messageId: string, userId?: string): Promise<{ transcript: string; transcriptWords: TranscriptWords | null; cached: boolean }> {
    const m = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, deletedAt: null, conversation: { tenantId } },
      select: { type: true, mediaUrl: true, mediaMime: true, transcript: true, transcriptWords: true },
    });
    if (!m) throw new NotFoundException('Mensagem não encontrada.');
    if (m.type !== 'audio') throw new BadRequestException('Só dá para transcrever áudio.');
    if (m.transcript !== null) return { transcript: m.transcript, transcriptWords: (m.transcriptWords as TranscriptWords | null) ?? null, cached: true };
    if (!transcribeOn()) throw new ServiceUnavailableException('Transcrição não configurada neste ambiente.');
    if (!m.mediaUrl?.startsWith(`media/${tenantId}/`)) throw new BadRequestException('O áudio ainda está sendo baixado. Tente de novo em instantes.');

    const plan = await this.usage.limits(tenantId);
    if (!plan) throw new ForbiddenException('Sem assinatura ativa');
    const { creditMarkupPct } = await this.platformGate(tenantId, plan);

    const obj = await this.storage.get(m.mediaUrl);
    if (obj.data.length > TRANSCRIBE_MAX_BYTES) throw new BadRequestException('Áudio grande demais para transcrever (limite de 25 MB).');
    const started = Date.now();
    const base = { tenantId, kind: 'transcribe' as const, provider: 'transcribe', model: env.AI_TRANSCRIBE_MODEL, tokensIn: 0, tokensOut: 0, conversationId, userId };
    try {
      const out = await transcribeAudio(obj.data, m.mediaMime || obj.mimeType);
      await this.aiUsage.record({ ...base, model: out.model, latencyMs: Date.now() - started, costUsd: transcribeCostUsd(out.seconds), creditMarkupPct });
      await this.prisma.message.updateMany({ where: { id: messageId, transcript: null }, data: { transcript: out.text, transcriptWords: out.words ?? Prisma.DbNull } });
      return { transcript: out.text, transcriptWords: out.words, cached: false };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.aiUsage.record({ ...base, latencyMs: Date.now() - started, error: reason.slice(0, 300) }).catch(() => undefined);
      this.log.warn(`transcrição falhou: ${reason}`, { kind: 'transcribe' });
      throw new BadRequestException('Não foi possível transcrever este áudio agora. Tente de novo.');
    }
  }

  // ---------- transcrição automática para a IA ----------

  /** Liga/desliga a transcrição automática (docs/transcricao-de-audio.md#transcrição-automática-para-a-ia). */
  async autoTranscribeSetting(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { aiAutoTranscribe: true } });
    return { autoTranscribe: t.aiAutoTranscribe, available: transcribeOn() };
  }

  async setAutoTranscribe(tenantId: string, on: boolean) {
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { aiAutoTranscribe: on } });
    return this.autoTranscribeSetting(tenantId);
  }

  /**
   * Antes de a IA ler a conversa: transcreve os áudios recentes ainda sem texto, se a empresa
   * ligou a opção e tem a feature `ai_transcribe`. Só os áudios que a IA vai ler (decisão de
   * 10/12/2026), no máximo `AUTO_TRANSCRIBE_MAX`. Devolve o texto por id da mensagem.
   * **Nunca lança**: o que falhar, a IA lê como "áudio que não foi transcrito".
   */
  async autoTranscribe(tenantId: string, conversationId: string, items: { id: string; type?: string | null; transcript?: string | null; internal?: boolean; direction?: string }[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    let pend = transcribeOn() ? items.filter((m) => m.type === 'audio' && m.transcript == null && !m.internal).slice(-AUTO_TRANSCRIBE_MAX) : [];
    // fotos do cliente (as da equipe a IA já sabe o que são)
    let fotos = items.filter((m) => m.type === 'image' && m.transcript == null && !m.internal && m.direction !== 'out').slice(-AUTO_VISION_MAX);
    if (!pend.length && !fotos.length) return out;
    try {
      const [t, plan] = await Promise.all([
        this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { aiAutoTranscribe: true, aiReadImages: true } }),
        this.usage.limits(tenantId),
      ]);
      const feats = plan?.limits.features ?? [];
      if (!t?.aiAutoTranscribe || !feats.includes('ai_transcribe')) pend = [];
      if (!t?.aiReadImages || !feats.includes('ai_vision')) fotos = [];
    } catch { return out; }
    for (const m of fotos) {
      try {
        const text = await this.describeOnce(tenantId, conversationId, m.id);
        if (text !== null) out.set(m.id, text);
      } catch (err) {
        this.log.warn(`leitura de foto falhou (${m.id}): ${err instanceof Error ? err.message : err}`, { kind: 'vision' });
      }
    }
    for (const m of pend) {
      try {
        const text = await this.transcribeOnce(tenantId, conversationId, m.id);
        if (text !== null) out.set(m.id, text);
      } catch (err) {
        this.log.warn(`transcrição automática falhou (${m.id}): ${err instanceof Error ? err.message : err}`, { kind: 'transcribe' });
      }
    }
    return out;
  }

  /**
   * Um áudio é transcrito uma vez só, mesmo com o agente e a IA de vendas pedindo juntos: quem
   * pega a trava transcreve; o outro espera o texto aparecer no banco.
   */
  private async transcribeOnce(tenantId: string, conversationId: string, messageId: string): Promise<string | null> {
    const lock = `ai:transcribe:lock:${messageId}`;
    if (await this.redis.set(lock, '1', 'PX', 90_000, 'NX')) {
      try {
        // o áudio chega antes do arquivo: espera o download para o nosso storage
        const ready = await pollUntil(async () => {
          const m = await this.prisma.message.findUnique({ where: { id: messageId }, select: { mediaUrl: true } });
          return m?.mediaUrl?.startsWith(`media/${tenantId}/`) ? true : null;
        }, AUTO_TRANSCRIBE_MEDIA_WAIT_MS);
        if (!ready) return null;
        return (await this.transcribe(tenantId, conversationId, messageId)).transcript;
      } finally {
        await this.redis.del(lock).catch(() => undefined);
      }
    }
    return pollUntil(async () => (await this.prisma.message.findUnique({ where: { id: messageId }, select: { transcript: true } }))?.transcript ?? null, AUTO_TRANSCRIBE_PEER_WAIT_MS);
  }

  /** Mesma trava da transcrição: agente e IA de vendas pedindo juntos descrevem a foto uma vez só. */
  private async describeOnce(tenantId: string, conversationId: string, messageId: string): Promise<string | null> {
    const lock = `ai:vision:lock:${messageId}`;
    if (await this.redis.set(lock, '1', 'PX', 90_000, 'NX')) {
      try {
        const ready = await pollUntil(async () => {
          const m = await this.prisma.message.findUnique({ where: { id: messageId }, select: { mediaUrl: true } });
          return m?.mediaUrl?.startsWith(`media/${tenantId}/`) ? true : null;
        }, AUTO_TRANSCRIBE_MEDIA_WAIT_MS);
        if (!ready) return null;
        return await this.describeImage(tenantId, conversationId, messageId);
      } finally {
        await this.redis.del(lock).catch(() => undefined);
      }
    }
    return pollUntil(async () => (await this.prisma.message.findUnique({ where: { id: messageId }, select: { transcript: true } }))?.transcript ?? null, AUTO_TRANSCRIBE_PEER_WAIT_MS);
  }

  /**
   * Foto do cliente → descrição curta guardada em `messages.transcript` (docs/agente-ia.md#fotos-do-cliente).
   * Uma vez por foto: já descrita, devolve o texto sem chamar a IA. 1 interação de IA (`vision`).
   */
  async describeImage(tenantId: string, conversationId: string, messageId: string): Promise<string | null> {
    const m = await this.prisma.message.findFirst({ where: { id: messageId, conversation: { tenantId } }, select: { type: true, mediaUrl: true, mediaMime: true, transcript: true } });
    if (!m || m.type !== 'image' || !m.mediaUrl) return null;
    if (m.transcript != null) return m.transcript;
    const obj = await this.storage.get(m.mediaUrl);
    const mime = (m.mediaMime || obj.mimeType || '').split(';')[0].trim().toLowerCase();
    if (!VISION_MIMES.includes(mime) || obj.data.length > VISION_MAX_BYTES) return null;
    const text = (await this.run({
      tenantId,
      kind: 'vision',
      conversationId,
      system: VISION_SYSTEM,
      messages: [{ role: 'user', content: 'Descreva a foto que o cliente mandou.', images: [{ mimeType: mime, data: obj.data.toString('base64') }] }],
      maxTokens: 250,
      temperature: 0,
    })).trim().slice(0, 1000);
    await this.prisma.message.update({ where: { id: messageId }, data: { transcript: text } });
    return text;
  }

  /** Liga/desliga a leitura de fotos (feature `ai_vision`). */
  async readImagesSetting(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { aiReadImages: true } });
    return { readImages: t.aiReadImages };
  }

  async setReadImages(tenantId: string, on: boolean) {
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { aiReadImages: on } });
    return this.readImagesSetting(tenantId);
  }

  /** Chamada + ledger (sucesso e falha). */
  private async call(input: RunInput, provider: AiProvider, model: string, opts: { own?: OwnKey; creditMarkupPct?: number }) {
    const { own } = opts;
    const started = Date.now();
    const base = { tenantId: input.tenantId, kind: input.kind, provider: provider.kind, conversationId: input.conversationId, userId: input.userId, ownKey: !!own };
    try {
      const out = await provider.complete({
        system: input.system,
        cachePrefixChars: input.cachePrefixChars,
        messages: input.messages,
        maxTokens: input.maxTokens ?? env.AI_MAX_TOKENS,
        temperature: input.temperature,
        timeoutMs: env.AI_TIMEOUT_MS,
        ...(own && { apiKey: own.apiKey, model }),
      });
      await this.aiUsage.record({ ...base, model: out.model, tokensIn: out.tokensIn, tokensOut: out.tokensOut, tokensCacheRead: out.tokensCacheRead ?? 0, tokensCacheWrite: out.tokensCacheWrite ?? 0, latencyMs: Date.now() - started, creditMarkupPct: opts.creditMarkupPct });
      if (own?.hadError) await this.ownKeys.markError(input.tenantId, null);
      if (!out.text) throw new BadRequestException('A IA não devolveu resposta.');
      return out.text;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // registra a falha (sem custo) para aparecer no diagnóstico em vez de sumir
      await this.aiUsage.record({ ...base, model, tokensIn: 0, tokensOut: 0, latencyMs: Date.now() - started, error: reason.slice(0, 300) }).catch(() => undefined);
      // chave revogada / sem crédito na conta do cliente: a tela de configuração mostra o motivo.
      // Limite por minuto do plano grátis não é defeito da chave: não acende o aviso.
      if (own && !(err instanceof AiBusyError && !err.daily)) await this.ownKeys.markError(input.tenantId, reason);
      this.log.warn(`IA (${input.kind}${own ? ', chave própria' : ''}) falhou: ${reason}`, { kind: input.kind });
      throw err;
    }
  }

  // ---------- copiloto ----------

  private async conversationContext(tenantId: string, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      include: {
        tenant: { select: { name: true } },
        contact: { select: { name: true, phone: true } },
        // apagada não entra no contexto da IA (docs/apagar-mensagens.md)
        messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: HISTORY_LIMIT, select: { id: true, direction: true, text: true, internal: true, type: true, transcript: true } },
      },
    });
    if (!conv) throw new BadRequestException('Conversa não encontrada');
    return { conv, history: [...conv.messages].reverse() };
  }

  /** Sugere a próxima resposta. O atendente revisa e envia — a IA nunca envia sozinha aqui. */
  async suggest(tenantId: string, conversationId: string, agent: { id: string; name: string }) {
    const { conv, history } = await this.conversationContext(tenantId, conversationId);
    const transcript = toTranscript(history);
    if (!transcript) throw new BadRequestException('A conversa ainda não tem mensagens para a IA ler.');
    return this.run({
      tenantId,
      kind: 'suggest',
      conversationId,
      userId: agent.id,
      system: suggestSystemPrompt({ businessName: conv.tenant.name, agentName: agent.name, contactName: conv.contact.name, contactPhone: conv.contact.phone }),
      messages: [transcriptMessage(transcript, 'Escreva a próxima mensagem do ATENDIMENTO.')],
      temperature: 0.4,
    });
  }

  /** Reescreve o que o atendente digitou, sem inventar conteúdo novo. */
  async rewrite(tenantId: string, text: string, tone: RewriteTone, agentId: string, conversationId?: string) {
    const clean = text.trim();
    if (clean.length < 2) throw new BadRequestException('Escreva a mensagem antes de pedir para reescrever.');
    return this.run({
      tenantId,
      kind: 'rewrite',
      conversationId,
      userId: agentId,
      system: rewriteSystemPrompt(tone),
      messages: [{ role: 'user', content: clean.slice(0, 2000) }],
      temperature: 0.3,
    });
  }

  /**
   * Resumo para quem vai assumir a conversa. Fica em cache na conversa, amarrado à última
   * mensagem: sem mensagem nova, devolve o salvo sem chamar a IA. `force` gera de novo.
   */
  async summary(tenantId: string, conversationId: string, agentId: string, force = false) {
    const cached = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: {
        summaryCache: true,
        summaryLastMessageId: true,
        summaryUpdatedAt: true,
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } },
      },
    });
    if (!cached) throw new BadRequestException('Conversa não encontrada');
    const lastMessageId = cached.messages[0]?.id ?? null;
    if (!force && cached.summaryCache && lastMessageId && cached.summaryLastMessageId === lastMessageId) {
      return { text: cached.summaryCache, updatedAt: cached.summaryUpdatedAt, cached: true };
    }

    const { history } = await this.conversationContext(tenantId, conversationId);
    const transcript = toTranscript(history);
    if (transcript.split('\n').length < 2) throw new BadRequestException('Conversa curta demais para resumir.');
    const text = await this.run({
      tenantId,
      kind: 'summary',
      conversationId,
      userId: agentId,
      system: summarySystemPrompt(),
      messages: [transcriptMessage(transcript, 'Resuma esta conversa.')],
      temperature: 0.2,
    });
    const updatedAt = new Date();
    // amarra à mensagem lida no início: se chegou outra durante a chamada, o próximo pedido regenera
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, tenantId },
      data: { summaryCache: text, summaryLastMessageId: lastMessageId, summaryUpdatedAt: updatedAt },
    });
    return { text, updatedAt, cached: false };
  }

  // ---------- usado pelo motor de fluxos ----------

  async flowAnswer(input: { tenantId: string; conversationId: string; businessName: string; instructions: string; knowledge?: string; history: { direction: 'in' | 'out'; text: string | null; internal?: boolean }[]; maxTokens?: number }) {
    const messages = toMessages(input.history);
    return this.run({
      tenantId: input.tenantId,
      kind: 'flow_answer',
      conversationId: input.conversationId,
      system: answerSystemPrompt({ businessName: input.businessName, instructions: input.instructions, knowledge: input.knowledge }),
      messages,
      maxTokens: input.maxTokens,
      temperature: 0.3,
    });
  }

  async flowClassify(input: { tenantId: string; conversationId: string; instructions: string; labels: { id: string; label: string }[]; text: string }) {
    return this.run({
      tenantId: input.tenantId,
      kind: 'flow_classify',
      conversationId: input.conversationId,
      system: classifySystemPrompt({ instructions: input.instructions, labels: input.labels }),
      messages: [{ role: 'user', content: input.text.slice(0, 2000) }],
      maxTokens: 20,
      temperature: 0,
    });
  }

  summaryOfUsage(tenantId: string) {
    return this.aiUsage.summary(tenantId);
  }
}
