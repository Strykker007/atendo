import { parsePortableAiAgentFile, toBundle } from '@atendo/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AGENT_DEFAULT_MAX_REPLIES, AGENT_TONES, type AgentStage, type AgentToolTargets, type AgentTurn, type AiAgentConfig, type AgentTone } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiService } from './ai.service';
import { agentSystemPrompt, parseAgentReply, stageOf, type AgentCatalog } from './agent-prompt';
import { toMessages, type HistoryItem } from './prompts';
import { KnowledgeService } from './knowledge.service';
import { queryFromHistory } from './knowledge-text';
import { AgentDto } from './ai-agents.dto';
import { cleanStages, clipField as clip } from './agent-stages';

const agentSelect = { id: true, name: true, persona: true, tone: true, rules: true, knowledge: true, stages: true, targets: true, maxReplies: true, isActive: true, createdAt: true, updatedAt: true } as const;

/** Agentes de IA com etapas (docs/agente-ia.md): cadastro, catálogo de alvos e a rodada com o modelo. */
@Injectable()
export class AiAgentsService {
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
    };
  }

  async create(tenantId: string, dto: AgentDto) {
    const stages = dto.stages?.length ? dto.stages : [{ id: 'inicio', name: 'Atendimento', goal: 'Entenda o que o contato precisa e ajude com base na base de conhecimento.', transitions: [], tools: [] }];
    return this.prisma.aiAgent.create({
      data: { tenantId, maxReplies: AGENT_DEFAULT_MAX_REPLIES, ...(await this.data(tenantId, { ...dto, stages })), name: clip(dto.name, 80) || 'Novo agente' },
      select: agentSelect,
    });
  }

  async update(tenantId: string, id: string, dto: AgentDto) {
    await this.get(tenantId, id);
    return this.prisma.aiAgent.update({ where: { id }, data: await this.data(tenantId, dto), select: agentSelect });
  }

  async remove(tenantId: string, id: string) {
    const { count } = await this.prisma.aiAgent.deleteMany({ where: { id, tenantId } });
    if (!count) throw new NotFoundException('Agente não encontrado.');
    return { ok: true };
  }

  /** Config do agente lida do banco, no formato do shared. */
  async config(tenantId: string, id: string): Promise<AiAgentConfig & { id: string }> {
    const a = await this.get(tenantId, id);
    return { ...a, tone: (a.tone in AGENT_TONES ? a.tone : 'friendly') as AgentTone, stages: a.stages as unknown as AgentStage[], targets: (a.targets ?? {}) as AgentToolTargets };
  }

  /**
   * Uma rodada: monta o prompt da etapa, chama o modelo (quota, teto e ledger no `AiService.run`)
   * e confere a resposta. Lança se a IA falhar ou devolver algo ilegível — quem chama entrega
   * para humano.
   */
  async turn(input: { tenantId: string; agent: AiAgentConfig & { id?: string }; stageId?: string | null; history: HistoryItem[]; contactName?: string | null; conversationId?: string; userId?: string }): Promise<AgentTurn & { catalog: AgentCatalog }> {
    const stage = stageOf(input.agent, input.stageId);
    if (!stage) throw new BadRequestException('O agente não tem etapas.');
    const messages = toMessages(input.history);
    if (!messages.length) throw new BadRequestException('Ainda não há mensagem do contato para responder.');
    const [tenant, catalog, sources] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: input.tenantId }, select: { name: true } }),
      this.catalog(input.tenantId),
      this.sourcesFor(input.tenantId, input.agent.id, input.history),
    ]);
    const raw = await this.ai.run({
      tenantId: input.tenantId,
      kind: 'flow_agent',
      conversationId: input.conversationId,
      userId: input.userId,
      system: agentSystemPrompt({ agent: input.agent, stage, businessName: tenant.name, catalog, contactName: input.contactName, sources }),
      messages,
      maxTokens: 600,
      temperature: 0.3,
    });
    const parsed = parseAgentReply(raw, { agent: input.agent, stage, catalog });
    if (!parsed) throw new BadRequestException('A IA devolveu uma resposta que não deu para entender.');
    return { ...parsed, ...(sources && { sources }), catalog };
  }

  /**
   * Trechos dos documentos para as últimas mensagens do contato. `null` = agente sem documento.
   * Busca que falha não derruba a rodada: segue como "nada encontrado" (a IA não inventa).
   */
  private async sourcesFor(tenantId: string, agentId: string | undefined, history: HistoryItem[]) {
    if (!agentId || !(await this.knowledge.hasDocs(tenantId, agentId))) return null;
    const q = queryFromHistory(history);
    return this.knowledge.search(tenantId, agentId, q).catch(() => []);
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
