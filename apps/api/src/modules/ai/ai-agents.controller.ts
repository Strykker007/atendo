import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { KNOWLEDGE_MAX_FILE_MB, parsePortableAiAgentFile, toBundle } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { type HistoryItem } from './prompts';
import { KnowledgeService } from './knowledge.service';
import { AgentDto, KnowledgeSearchDto, SimulateDto } from './ai-agents.dto';
import { AiAgentsService } from './ai-agents';

/**
 * Tela Agentes de IA. Mesma permissão de quem monta fluxos (é lá que o agente entra) e mesma
 * feature do bloco IA nos fluxos.
 */
@Controller('ai/agents')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, FeatureGuard)
@RequirePermission('flows.manage')
@RequireFeature('ai_flows')
export class AiAgentsController {
  constructor(
    private readonly agents: AiAgentsService,
    private readonly knowledge: KnowledgeService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.agents.list(u.tenantId);
  }

  @Get('catalog')
  catalog(@CurrentUser() u: AuthUser) {
    return this.agents.catalog(u.tenantId);
  }

  /** Exportar (docs/20-modelos-de-perfil.md): todos ou `?ids=a,b`. Documentos e departamentos não vão. */
  @Get('export')
  async exportAgents(@CurrentUser() u: AuthUser, @Query('ids') ids?: string) {
    const { agentsToPortable } = await import('../tenants/portable-db');
    const { items, warnings } = await agentsToPortable(this.prisma, u.tenantId, ids ? ids.split(',').filter(Boolean) : undefined);
    return { bundle: toBundle('ai-agent', items), warnings };
  }

  /** Importar: arquivo individual ou lote; nome repetido vira "(cópia)"; etiquetas e motivos pelo nome. */
  @Post('import')
  async importAgents(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    const { createAgentsFromPortable } = await import('../tenants/portable-db');
    try {
      const items = parsePortableAiAgentFile((body as { portable?: unknown })?.portable ?? body);
      return await createAgentsFromPortable(this.prisma, u.tenantId, items, 'copy');
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Arquivo inválido.');
    }
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.agents.get(u.tenantId, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: AgentDto) {
    return this.agents.create(u.tenantId, dto);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: AgentDto) {
    return this.agents.update(u.tenantId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.agents.remove(u.tenantId, id);
  }

  // ---- documentos do agente (docs/agente-ia.md#documentos) ----

  @Get(':id/knowledge')
  docs(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.knowledge.list(u.tenantId, id);
  }

  @Post(':id/knowledge')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: KNOWLEDGE_MAX_FILE_MB * 1024 * 1024, files: 1 } }))
  uploadDoc(@CurrentUser() u: AuthUser, @Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.knowledge.upload(u.tenantId, id, u.id, file);
  }

  @Delete(':id/knowledge/:docId')
  removeDoc(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('docId') docId: string) {
    return this.knowledge.remove(u.tenantId, id, docId);
  }

  /** Testar a busca: o que o agente leria para esta pergunta. Não chama o modelo de chat. */
  @Post(':id/knowledge/search')
  async searchDocs(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: KnowledgeSearchDto) {
    await this.agents.get(u.tenantId, id);
    return this.knowledge.search(u.tenantId, id, dto.q);
  }

  /**
   * Simulador: conversa de mentira com o agente salvo. Mostra a resposta, a etapa e as ações que
   * ELE PEDIRIA — nada é executado e nenhuma mensagem sai. Conta como interação de IA.
   */
  @Post(':id/simulate')
  async simulate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SimulateDto) {
    const agent = await this.agents.config(u.tenantId, id);
    const history: HistoryItem[] = dto.messages.map((m) => ({ direction: m.from === 'contact' ? 'in' : 'out', text: m.text }));
    const { catalog: _c, ...turn } = await this.agents.turn({ tenantId: u.tenantId, agent, stageId: dto.stageId, history, userId: u.id });
    void _c;
    return turn;
  }
}
