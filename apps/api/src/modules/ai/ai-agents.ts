import { parsePortableAiAgentFile, toBundle, SALES_INTENT_LABEL, SALES_OBJECTION_LABEL, SALES_PROFILE_LABEL, SALES_TEMPERATURE_LABEL } from '@atendo/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AGENT_DEFAULT_MAX_REPLIES, AGENT_DOCS_MODES, AGENT_TONES, type AgentDocsMode, type AgentStage, type AgentToolTargets, type AgentTurn, type AiAgentConfig, type AgentTone, type KnowledgeHit, type AgentFile, AGENT_MAX_FILES, CONTENT_MEDIA_RULES } from '@atendo/shared';
import { AppLogger } from '../../common/observability/app-logger';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiService } from './ai.service';
import { agentSystemParts, argueSystemPrompt, clientReadingLine, parseAgentReply, stageOf, type AgentCatalog } from './agent-prompt';
import { toMessages, toTranscript, type HistoryItem } from './prompts';
import { KnowledgeService } from './knowledge.service';
import { QUERY_EXPANSION_SYSTEM, keywordTerms, parseExpansion, queryFromHistory } from './knowledge-text';
import { AgentDto } from './ai-agents.dto';
import { cleanStages, clipField as clip } from './agent-stages';

const agentSelect = { id: true, name: true, persona: true, tone: true, rules: true, knowledge: true, stages: true, targets: true, maxReplies: true, isActive: true, docsMode: true, isSeller: true, files: true, createdAt: true, updatedAt: true } as const;

/**
 * Arquivos do agente (docs/agente-ia.md#arquivos): só chaves do próprio tenant (vindas do upload),
 * formato que o WhatsApp aceita e descrição preenchida — é por ela que a IA decide.
 */
export function cleanFiles(tenantId: string, raw: unknown): AgentFile[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentFile[] = [];
  for (const o of raw.slice(0, AGENT_MAX_FILES) as Record<string, unknown>[]) {
    if (!o || typeof o !== 'object') continue;
    const kind = String(o.kind ?? '') as AgentFile['kind'];
    const mediaKey = String(o.mediaKey ?? '');
    const description = clip(String(o.description ?? ''), 500);
    if (!(kind in CONTENT_MEDIA_RULES) || !mediaKey.startsWith(`media/${tenantId}/`) || !description) continue;
    const id = clip(String(o.id ?? ''), 40).replace(/[^\w-]/g, '') || Math.random().toString(36).slice(2, 10);
    if (out.some((f) => f.id === id)) continue;
    out.push({
      id, kind, mediaKey, description,
      ...(o.mediaName ? { mediaName: clip(String(o.mediaName), 120) } : {}),
      ...(o.mimeType ? { mimeType: clip(String(o.mimeType), 120) } : {}),
      ...(typeof o.size === 'number' ? { size: o.size } : {}),
      ...(o.caption && kind !== 'audio' ? { caption: clip(String(o.caption), 1000) } : {}),
    });
  }
  return out;
}

/** Agentes de IA com etapas (docs/agente-ia.md): cadastro, catálogo de alvos e a rodada com o modelo. */
@Injectable()
export class AiAgentsService {
  private readonly log = new AppLogger(AiAgentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly knowledge: KnowledgeService,
  ) {}

  list(tenantId: string) {
    return this.prisma.aiAgent.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: agentSelect });
  }

  async get(tenantId: string, id: string) {
    const a = await this.prisma.aiAgent.findFirst({ where: { id, tenantId }, select: agentSelect });
    if (!a) throw new NotFoundException('Agente não encontrado.');
    return a;
  }

  /** Nomes dos alvos do cliente — o editor escolhe por aqui e a IA recebe só os liberados. */
  async catalog(tenantId: string): Promise<AgentCatalog> {
    const [departments, tags, closeReasons, attrs] = await Promise.all([
      this.prisma.department.findMany({ where: { tenantId, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.tag.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }),
      this.prisma.closeReason.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.contactAttribute.findMany({ where: { tenantId }, distinct: ['label'], orderBy: { label: 'asc' }, select: { label: true }, take: 100 }),
    ]);
    return { departments, tags, closeReasons, customFields: attrs.map((a) => a.label) };
  }

  /** Alvos só do próprio cliente: id de outro tenant some aqui, não chega à IA. */
  private async cleanTargets(tenantId: string, raw: unknown): Promise<AgentToolTargets> {
    const o = (raw ?? {}) as Record<string, unknown>;
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : []);
    const cat = await this.catalog(tenantId);
    const keep = (list: { id: string }[], v: unknown) => ids(v).filter((id) => list.some((x) => x.id === id));
    return {
      departmentIds: keep(cat.departments, o.departmentIds),
      tagIds: keep(cat.tags, o.tagIds),
      closeReasonIds: keep(cat.closeReasons, o.closeReasonIds),
      contactFields: ids(o.contactFields).filter((k) => ['name', 'email', 'address', 'note1', 'note2'].includes(k) || (k.startsWith('attribute:') && k.length > 10)),
    };
  }

  private async data(tenantId: string, dto: AgentDto) {
    return {
      ...(dto.name !== undefined && { name: clip(dto.name, 80) || 'Agente' }),
      ...(dto.persona !== undefined && { persona: clip(dto.persona, 2000) }),
      ...(dto.tone !== undefined && { tone: dto.tone }),
      ...(dto.rules !== undefined && { rules: clip(dto.rules, 4000) }),
      ...(dto.knowledge !== undefined && { knowledge: clip(dto.knowledge, 20000) }),
      ...(dto.stages !== undefined && { stages: cleanStages(dto.stages) as never }),
      ...(dto.targets !== undefined && { targets: (await this.cleanTargets(tenantId, dto.targets)) as never }),
      ...(dto.maxReplies !== undefined && { maxReplies: dto.maxReplies }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      ...(dto.docsMode !== undefined && { docsMode: dto.docsMode }),
      ...(dto.isSeller !== undefined && { isSeller: dto.isSeller }),
      ...(dto.files !== undefined && { files: cleanFiles(tenantId, dto.files) as never }),
    };
  }

  /** Um vendedor por empresa: marcar este desmarca os outros (docs/ia-vendedora.md). */
  private async oneSeller(tenantId: string, keepId: string, dto: AgentDto) {
    if (dto.isSeller) await this.prisma.aiAgent.updateMany({ where: { tenantId, isSeller: true, id: { not: keepId } }, data: { isSeller: false } });
  }

  /** O agente vendedor da empresa, ou null. */
  async seller(tenantId: string) {
    return this.prisma.aiAgent.findFirst({ where: { tenantId, isSeller: true }, select: { id: true, name: true, isActive: true } });
  }

  async create(tenantId: string, dto: AgentDto) {
    const stages = dto.stages?.length ? dto.stages : [{ id: 'inicio', name: 'Atendimento', goal: 'Entenda o que o contato precisa e ajude com base na base de conhecimento.', transitions: [], tools: [] }];
    const a = await this.prisma.aiAgent.create({
      data: { tenantId, maxReplies: AGENT_DEFAULT_MAX_REPLIES, ...(await this.data(tenantId, { ...dto, stages })), name: clip(dto.name, 80) || 'Novo agente' },
      select: agentSelect,
    });
    await this.oneSeller(tenantId, a.id, dto);
    return a;
  }

  async update(tenantId: string, id: string, dto: AgentDto) {
    await this.get(tenantId, id);
    const a = await this.prisma.aiAgent.update({ where: { id }, data: await this.data(tenantId, dto), select: agentSelect });
    await this.oneSeller(tenantId, id, dto);
    return a;
  }

  async remove(tenantId: string, id: string) {
    const { count } = await this.prisma.aiAgent.deleteMany({ where: { id, tenantId } });
    if (!count) throw new NotFoundException('Agente não encontrado.');
    return { ok: true };
  }

  /** Config do agente lida do banco, no formato do shared. */
  async config(tenantId: string, id: string): Promise<AiAgentConfig & { id: string }> {
    const a = await this.get(tenantId, id);
    return { ...a, tone: (a.tone in AGENT_TONES ? a.tone : 'friendly') as AgentTone, docsMode: (a.docsMode in AGENT_DOCS_MODES ? a.docsMode : 'search') as AgentDocsMode, stages: a.stages as unknown as AgentStage[], targets: (a.targets ?? {}) as AgentToolTargets, files: Array.isArray(a.files) ? (a.files as unknown as AgentFile[]) : [] };
  }

  /**
   * Uma rodada: monta o prompt da etapa, chama o modelo (quota, teto e ledger no `AiService.run`)
   * e confere a resposta. Lança se a IA falhar ou devolver algo ilegível — quem chama entrega
   * para humano.
   */
  async turn(input: { tenantId: string; agent: AiAgentConfig & { id?: string }; stageId?: string | null; history: HistoryItem[]; contactName?: string | null; conversationId?: string; userId?: string; clientReading?: string | null; takeover?: boolean }): Promise<AgentTurn & { catalog: AgentCatalog }> {
    const stage = stageOf(input.agent, input.stageId);
    if (!stage) throw new BadRequestException('O agente não tem etapas.');
    const messages = toMessages(input.history);
    if (!messages.length) throw new BadRequestException('Ainda não há mensagem do contato para responder.');
    const [tenant, catalog, docs] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: input.tenantId }, select: { name: true } }),
      this.catalog(input.tenantId),
      this.docsFor(input.tenantId, input.agent, input.history, input.conversationId),
    ]);
    const prompt = agentSystemParts({ agent: input.agent, stage, businessName: tenant.name, catalog, contactName: input.contactName, sources: docs?.sources ?? null, fullDocs: docs?.full, clientReading: input.clientReading, takeover: input.takeover });
    const raw = await this.ai.run({
      tenantId: input.tenantId,
      kind: 'flow_agent',
      conversationId: input.conversationId,
      userId: input.userId,
      // prefixo estável primeiro: cache de prompt (docs/15-ia.md#cache-de-prompt)
      system: `${prompt.stable}\n\n${prompt.variable}`,
      cachePrefixChars: prompt.stable.length,
      messages,
      maxTokens: 600,
      temperature: 0.3,
    });
    const parsed = parseAgentReply(raw, { agent: input.agent, stage, catalog });
    if (!parsed) throw new BadRequestException('A IA devolveu uma resposta que não deu para entender.');
    return {
      ...parsed,
      ...(docs?.sources && { sources: docs.sources }),
      ...(docs?.terms && { searchTerms: docs.terms }),
      ...(docs?.full && { readFull: { docs: docs.full.length, chars: docs.full.reduce((n, d) => n + d.text.length, 0) } }),
      catalog,
    };
  }

  /**
   * "Argumentar" (docs/ia-vendedora.md#argumentar): a ideia que o vendedor digitou vira a mensagem de
   * venda, com a base do agente vendedor e as técnicas de venda. Volta para o campo: o vendedor revisa
   * e envia. Conta como 1 interação de IA (`argue`).
   */
  async argue(tenantId: string, conversationId: string, text: string, user: { id: string; name: string }): Promise<string> {
    const ideia = text.trim();
    if (ideia.length < 2) throw new BadRequestException('Escreva a ideia (ex.: "cliente achou caro") antes de pedir o argumento.');
    const agente = await this.prisma.aiAgent.findFirst({ where: { tenantId, isSeller: true }, select: agentSelect });
    if (!agente) throw new BadRequestException('Nenhum agente está marcado como vendedor. Em Fluxos → Agentes de IA, abra o agente e marque "Vendedor da empresa".');
    if (!agente.isActive) throw new BadRequestException(`O agente vendedor "${agente.name}" está desligado. Ligue-o em Fluxos → Agentes de IA.`);
    const agent = agente as unknown as AiAgentConfig & { id: string };
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: {
        tenant: { select: { name: true } },
        contact: { select: { name: true } },
        salesSignal: { select: { temperature: true, intent: true, details: true } },
        messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, direction: true, text: true, internal: true, type: true, transcript: true } },
      },
    });
    if (!conv) throw new BadRequestException('Conversa não encontrada');
    const msgs = [...conv.messages].reverse();
    const lidas = await this.ai.autoTranscribe(tenantId, conversationId, msgs);
    const history = msgs.map((m) => (lidas.has(m.id) ? { ...m, transcript: lidas.get(m.id)! } : m)) as HistoryItem[];
    // a busca nos documentos usa a conversa e a ideia do vendedor ("garantia", "parcelamento")
    const docs = await this.docsFor(tenantId, agent, [...history, { direction: 'in', text: ideia } as HistoryItem], conversationId);
    const det = (conv.salesSignal?.details ?? {}) as { objection?: string | null; profile?: string | null; reason?: string | null };
    const clientReading = conv.salesSignal ? clientReadingLine({ temperature: conv.salesSignal.temperature, intent: conv.salesSignal.intent, ...det }, { temperature: SALES_TEMPERATURE_LABEL, intent: SALES_INTENT_LABEL, objection: SALES_OBJECTION_LABEL, profile: SALES_PROFILE_LABEL }) : null;
    const transcript = toTranscript(history);
    const out = await this.ai.run({
      tenantId,
      kind: 'argue',
      conversationId,
      userId: user.id,
      system: argueSystemPrompt({ agent, businessName: conv.tenant.name, sellerName: user.name, contactName: conv.contact.name, clientReading, sources: docs?.sources ?? null, fullDocs: docs?.full ?? null }),
      messages: [{ role: 'user', content: `${transcript ? `<conversa>\n${transcript}\n</conversa>\n\n` : ''}<ideia_do_vendedor>\n${ideia.slice(0, 2000)}\n</ideia_do_vendedor>\n\nEscreva a mensagem pronta para o vendedor enviar.` }],
      maxTokens: 500,
      temperature: 0.4,
    });
    return out.trim().replace(/^"(.*)"$/s, '$1');
  }

  /**
   * O que a IA lê dos documentos nesta rodada. `null` = agente sem documento. Modo `full`: o texto
   * inteiro (se couber; senão cai na busca). Modo `search`: os trechos das últimas mensagens do
   * contato. Busca que falha não derruba a rodada: segue como "nada encontrado" (a IA não inventa).
   */
  private async docsFor(tenantId: string, agent: AiAgentConfig & { id?: string }, history: HistoryItem[], conversationId?: string): Promise<{ sources?: KnowledgeHit[]; full?: { name: string; text: string }[]; terms?: string } | null> {
    if (!agent.id || !(await this.knowledge.hasDocs(tenantId, agent.id))) return null;
    if (agent.docsMode === 'full') {
      const full = await this.knowledge.fullText(tenantId, agent.id).catch(() => null);
      if (full) return { full };
      this.log.warn(`agente ${agent.id}: documentos grandes demais para ler inteiros; usando a busca por trechos`);
    }
    return this.searchDocs(tenantId, agent.id, queryFromHistory(history), conversationId);
  }

  /** Busca nos documentos com a pergunta reescrita (também usada pelo "testar busca" do editor). */
  async searchDocs(tenantId: string, agentId: string, q: string, conversationId?: string): Promise<{ sources: KnowledgeHit[]; terms?: string }> {
    const terms = await this.expandQuery(tenantId, q, conversationId);
    const sources = await this.knowledge.search(tenantId, agentId, q, { extra: terms }).catch(() => []);
    return { sources, ...(terms && { terms }) };
  }

  /**
   * Pergunta do contato → termos que o documento usa ("andar nu" → "nudez, despido, trajes…").
   * Chamada curta, no ledger como `knowledge` (custo de documento, não é interação). Falhou, está
   * sem cota ou a mensagem é só cumprimento: busca só com a pergunta, como antes.
   */
  private async expandQuery(tenantId: string, q: string, conversationId?: string): Promise<string | undefined> {
    if (!q.trim() || !keywordTerms(q).length) return undefined;
    try {
      const raw = await this.ai.run({ tenantId, kind: 'knowledge', conversationId, system: QUERY_EXPANSION_SYSTEM, messages: [{ role: 'user', content: q.slice(-600) }], maxTokens: 120, temperature: 0 });
      return parseExpansion(raw) || undefined;
    } catch {
      return undefined;
    }
  }

  /** Exportar agentes (docs/20-modelos-de-perfil.md): todos ou só os `ids`. */
  async exportPortable(tenantId: string, ids?: string[]) {
    const { agentsToPortable } = await import('../tenants/portable-db');
    const { items, warnings } = await agentsToPortable(this.prisma, tenantId, ids);
    return { bundle: toBundle('ai-agent', items), warnings };
  }

  /** Importar agentes: arquivo individual ou lote; nome repetido vira "(cópia)". */
  async importPortable(tenantId: string, body: unknown) {
    const { createAgentsFromPortable } = await import('../tenants/portable-db');
    try {
      const items = parsePortableAiAgentFile((body as { portable?: unknown })?.portable ?? body);
      return await createAgentsFromPortable(this.prisma, tenantId, items, 'copy');
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Arquivo inválido.');
    }
  }
}
