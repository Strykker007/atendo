import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import type { FlowRun } from '@prisma/client';
import { type ContentItem } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsService } from '../conversations/conversations.service';
import { ConversationNotesService } from '../conversations/conversation-notes.service';
import { interpolate, type InterpolateCtx } from '../../common/interpolation/answer';
import { NumbersService } from '../whatsapp/numbers.service';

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
    @Inject(forwardRef(() => NumbersService)) private readonly numbers: NumbersService,
  ) {}

  async send(conversationId: string, text?: string, minGapMs?: number) {
    if (!text) return;
    await this.conversations.sendAsSystem(conversationId, text, undefined, undefined, { minGapMs });
  }

  /** Uma mensagem do Conteúdo. Anexo removido na importação (`_reconfig`) é pulado; áudio não leva legenda. */
  async sendItem(conversationId: string, it: ContentItem, ctx: InterpolateCtx | null, minGapMs?: number) {
    // ctx nulo = texto já interpolado (mensagens automáticas)
    const text = it.text ? (ctx ? interpolate(it.text, ctx) : it.text) : undefined;
    if (it.kind === 'template') return this.sendTemplateItem(conversationId, it, ctx, minGapMs);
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

  /**
   * Item "Template" do Conteúdo (docs/fluxos.md#template). Conversa enviando por número oficial:
   * sai como template, conferido na Meta NESSE número (dispensa a janela de 24h, conta na quota de
   * templates). Conversa em QR Code: não existe template — sai o texto dele (lido no número oficial
   * em que foi escolhido) como mensagem comum, com as mesmas regras de qualquer mensagem do robô.
   * Os valores aceitam {{variáveis}} do fluxo e do contato.
   */
  async sendTemplateItem(conversationId: string, it: ContentItem, ctx: InterpolateCtx | null, minGapMs?: number) {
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
}
