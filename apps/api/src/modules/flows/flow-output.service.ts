import { Injectable, Logger } from '@nestjs/common';
import type { FlowRun } from '@prisma/client';
import { type ContentItem } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsService } from '../conversations/conversations.service';
import { ConversationNotesService } from '../conversations/conversation-notes.service';
import { interpolate, type InterpolateCtx } from './answer';

/**
 * Saída do motor de fluxos: mandar texto/mídia/menu na conversa e avisar a equipe por nota
 * interna. Camada de baixo do motor (docs/plano-arquitetura.md, Fase 2): não chama o motor.
 */
@Injectable()
export class FlowOutputService {
  private readonly log = new Logger(FlowOutputService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly notes: ConversationNotesService,
  ) {}

  async send(conversationId: string, text?: string, minGapMs?: number) {
    if (!text) return;
    await this.conversations.sendAsSystem(conversationId, text, undefined, undefined, { minGapMs });
  }

  /** Uma mensagem do Conteúdo. Anexo removido na importação (`_reconfig`) é pulado; áudio não leva legenda. */
  async sendItem(conversationId: string, it: ContentItem, ctx: InterpolateCtx | null, minGapMs?: number) {
    // ctx nulo = texto já interpolado (mensagens automáticas)
    const text = it.text ? (ctx ? interpolate(it.text, ctx) : it.text) : undefined;
    if (it.kind === 'text') return this.send(conversationId, text, minGapMs);
    if (!it.mediaKey) return;
    const audio = it.kind === 'audio';
    await this.conversations.sendAsSystem(conversationId, audio ? undefined : text || undefined, { key: it.mediaKey, type: it.kind, name: it.mediaName, ...(audio && { voice: it.voice !== false }) }, undefined, { minGapMs });
  }

  /** Pergunta com opções: botões/lista na Meta, lista numerada na Evolution. */
  async sendMenu(conversationId: string, text: string, options: { id: string; title: string; description?: string }[], listButton?: string) {
    await this.conversations.sendAsSystem(conversationId, text, undefined, { options, listButton });
  }

  /**
   * Algo no fluxo não saiu como desenhado, mas não é motivo para parar o atendimento.
   * A equipe precisa saber: nota interna na conversa (só a equipe vê) + aviso na execução
   * (aparece na lista de execuções do editor). Falhar em silêncio não é opção.
   */
  async warnTeam(run: FlowRun & { flow: { name: string } }, text: string) {
    this.log.warn(`fluxo ${run.flowId} run ${run.id}: ${text}`);
    await this.prisma.flowRun.update({ where: { id: run.id }, data: { error: `aviso — ${text}`.slice(0, 1000) } });
    await this.notes.systemNote(run.conversationId, `Fluxo "${run.flow.name}" — ${text}`).catch((err) => {
      this.log.warn(`nota de aviso do fluxo não gravada: ${err instanceof Error ? err.message : err}`);
    });
  }
}
