import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConversationsService } from './conversations.service';
import { ConversationQueryService } from './conversation-query.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NumbersService } from '../whatsapp/numbers.service';
import { ConversationHooks } from './conversation-hooks';
import { pixMessage } from '../pix-keys/pix-keys.service';
import { OUTCOME_LABELS_DEFAULT } from '../tenants/tenant-settings.service';
import { env } from '../../config/env';
import { type AuthUser } from '../auth/current-user.decorator';
import { SurveyRunnerService } from '../satisfaction/survey-runner.service';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { ConversationStartService } from './conversation-start.service';
import { BulkCloseDto, SendDto, StartDto, StatusDto, TypingDto, assertCanCloseInternal, assertOutcome } from './conversations.dto';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de ConversationsController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class ConversationCommandsService {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly starter: ConversationStartService,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly prisma: PrismaService,
    private readonly numbers: NumbersService,
    private readonly surveys: SurveyRunnerService,
    private readonly queries: ConversationQueryService,
    private readonly hooks: ConversationHooks,
  ) {}

  /** nome dos resultados na empresa (Configurações → Encerramento), para as mensagens de erro */
  private async outcomeLabels(tenantId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true, lostLabel: true } });
    return s ? { won: s.wonLabel, lost: s.lostLabel } : OUTCOME_LABELS_DEFAULT;
  }


  /**
   * Encerrar vários de uma vez.
   *
   * O `ConversationScopeGuard` não cobre esta rota — ele olha `:id` e aqui a lista vem no
   * corpo. Quem recorta é o service, e isso está dito lá.
   */
  async bulkClose(u: AuthUser, dto: BulkCloseDto) {
    // valor é por atendimento: "Comprou" em massa repetiria o mesmo valor e inflaria o faturamento
    if (dto.internal) assertCanCloseInternal(u);
    else {
      const labels = await this.outcomeLabels(u.tenantId);
      // sem venda (empresa de atendimento) não há valor a repetir: "Resolvido" em massa vale
      const vendas = (await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { salesEnabled: true } }))?.salesEnabled ?? true;
      if (dto.outcome === 'won' && vendas) throw new BadRequestException(`“${labels.won}” é encerrado um a um, com o valor de cada venda.`);
      assertOutcome(dto, true, labels);
    }
    return this.lifecycle.closeMany(u.tenantId, u, dto.ids, { outcome: dto.outcome ?? 'none', tagIds: dto.tagIds, closeReasonId: dto.closeReasonId, internal: dto.internal });
  }



  /**
   * Iniciar conversa (disparo ativo): o atendente fala primeiro com um contato existente ou um
   * telefone novo. Fora da rota `:id`, então o escopo de número é checado no service.
   */
  async start(u: AuthUser, dto: StartDto) {
    let template;
    if (dto.template) {
      // o número tem de ser do tenant ANTES de perguntar à Meta pelos templates dele
      await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: dto.numberId, tenantId: u.tenantId, deletedAt: null }, select: { id: true } });
      template = { ...dto.template, definition: await this.numbers.template(dto.numberId, dto.template.name, dto.template.language) };
    }
    return this.starter.start(u.tenantId, u, { numberId: dto.numberId, contactId: dto.contactId, phone: dto.phone, name: dto.name, text: dto.text, template, idempotencyKey: dto.idempotencyKey }, (numberId, phone) => this.numbers.hasWhatsApp(numberId, phone));
  }















  async send(u: AuthUser, id: string, dto: SendDto) {
    const r = await this.enviar(u, id, dto);
    // resposta de uma pessoa: a IA de vendas reavalia (nunca atrasa nem derruba o envio)
    await this.hooks.outbound(u.tenantId, id);
    return r;
  }

  private async enviar(u: AuthUser, id: string, dto: SendDto) {
    // mediaKey só pode apontar para o storage do próprio tenant
    if (dto.mediaKey && !dto.mediaKey.startsWith(`media/${u.tenantId}/`)) throw new BadRequestException('mediaKey inválida');
    if (dto.template) {
      // janela expirada no composer: o template é conferido na Meta no número DA CONVERSA
      // número de ENVIO: depois de trocar, o template é o do número novo (docs/troca-de-numero.md)
      const conv = await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId: u.tenantId }, select: { contactId: true } });
      const canal = await this.conversations.channelNumberOf(u.tenantId, id);
      if (canal.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');
      const definition = await this.numbers.template(canal.id, dto.template.name, dto.template.language);
      const { systemMedia: _m, ...msg } = await this.conversations.templateMessage(u.tenantId, conv.contactId, definition, dto.template, { agentName: u.name });
      return this.conversations.send(u.tenantId, u, id, { ...msg, expectedNumberId: dto.expectedNumberId, idempotencyKey: dto.idempotencyKey });
    }
    if (dto.pixKeyId) {
      const k = await this.prisma.pixKey.findFirst({ where: { id: dto.pixKeyId, tenantId: u.tenantId } });
      if (!k) throw new NotFoundException('Chave Pix não encontrada');
      // cartão no painel só quando ele sai de fato como cartão — senão o atendente via um botão
      // "Copiar chave Pix" que o contato não tem
      const { content, ...pix } = pixMessage(k);
      return this.conversations.send(u.tenantId, u, id, { type: 'text', ...pix, ...(env.EVOLUTION_PIX_BUTTON && { content }), simulateTypingChars: pix.text.length, expectedNumberId: dto.expectedNumberId, idempotencyKey: dto.idempotencyKey });
    }
    const { pixKeyId: _pix, mentions, ...rest } = dto;
    // menção só existe em grupo: em conversa individual o campo é descartado, não vira erro
    const grupo = mentions?.length ? (await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { contact: { select: { isGroup: true } } } }))?.contact.isGroup : false;
    return this.conversations.send(u.tenantId, u, id, { ...rest, ...(grupo && { mentions }), template: undefined });
  }










  async status(u: AuthUser, id: string, dto: StatusDto) {
    // contato isento (docs/contatos-isentos.md): encerra sem resultado, sem pesquisa e fora dos
    // relatórios — como o interno, mas sem exigir a permissão (a marca já foi decidida antes)
    const isento = dto.status === 'closed' && !dto.internal && !!(await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { ticketExempt: true } }))?.ticketExempt;
    if (isento) Object.assign(dto, { outcome: 'none', value: undefined, items: undefined, products: undefined, notes: undefined, surveyId: null });
    const interno = dto.status === 'closed' && !!dto.internal;
    if (interno) assertCanCloseInternal(u);
    else if (dto.status === 'closed' && !isento) {
      const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { requireSaleValue: true, salesEnabled: true, wonLabel: true, lostLabel: true } });
      // sem venda (empresa de atendimento): o resultado continua obrigatório, mas valor, itens e
      // observação de venda não existem — descartados aqui para nenhum caminho gravar venda
      if (s && !s.salesEnabled) Object.assign(dto, { value: undefined, items: undefined, products: undefined, notes: undefined });
      const pago = dto.outcome === 'won' && s?.salesEnabled !== false ? (await this.lifecycle.pagosAbertos(id)).total : 0;
      assertOutcome(dto, (s?.requireSaleValue ?? true) && s?.salesEnabled !== false, s ? { won: s.wonLabel, lost: s.lostLabel } : undefined, pago);
    }
    // pesquisa: conferida ANTES de encerrar (id inválido não pode fechar sem ela). Interno não tem
    const pesquisa = dto.status === 'closed' && !interno && !isento ? await this.surveys.resolve(u.tenantId, dto.surveyId) : null;
    // consultor do atendimento: o dono antes de encerrar (gerente encerrando pelo time não leva a nota)
    const dono = pesquisa ? await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { assigneeId: true } }) : null;
    const conv = await this.lifecycle.setStatus(u.tenantId, id, dto.status, u.id, dto.status === 'closed' ? { outcome: dto.outcome ?? 'none', value: dto.value, tagIds: dto.tagIds, products: dto.products, items: dto.items, notes: dto.notes, closeNote: dto.closeNote, closeReasonId: dto.closeReasonId, internal: interno } : undefined);
    // Fluxo de encerramento roda depois de fechar (a conversa reabre sozinha se ele falar).
    // Sem escolha no modal, vale o fluxo padrão configurado — é o caso comum: pesquisa de
    // satisfação que precisa sair em TODO encerramento, e depender de alguém lembrar de
    // escolher na hora é o mesmo que não existir.
    // O padrão do desfecho (Comprou/Não comprou) ganha do geral. `null` explícito
    // é "Nenhum" escolhido no modal — não cai no padrão.
    // "comprou" dito por uma pessoa: a IA de vendas confere se houve compra (docs/ia-vendas.md); só enfileira
    if (dto.status === 'closed' && dto.outcome === 'won' && !interno && !isento) await this.hooks.won(u.tenantId, id);
    if (dto.status === 'closed') {
      let fluxo = dto.flowId;
      // interno não tem resultado nem pesquisa padrão: só dispara o fluxo escolhido explicitamente
      if (fluxo === undefined && (interno || isento)) fluxo = null;
      if (fluxo === undefined) {
        const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { onCloseFlowId: true, wonFlowId: true, lostFlowId: true } });
        const porDesfecho = dto.outcome === 'won' ? s?.wonFlowId : s?.lostFlowId;
        fluxo = porDesfecho ?? s?.onCloseFlowId ?? null;
      }
      // a pesquisa substitui o fluxo: o fluxo reabre a conversa para falar, e duas automações
      // perguntando ao mesmo tempo confundem o cliente (docs/pesquisa-de-satisfacao.md)
      // aviso de encerramento ao cliente (se ligado): antes da pesquisa, que é a última palavra.
      // Interno não avisa — é conversa da equipe, não atendimento
      if (!interno) await this.conversations.sendCloseNotice(u.tenantId, id, u.id);
      if (pesquisa) await this.surveys.sendOnClose(u.tenantId, id, pesquisa, dono?.assigneeId ?? u.id).catch(() => undefined);
      else if (fluxo) await this.hooks.runCloseFlow(u.tenantId, id, fluxo);
    }
    return conv;
  }





  /**
   * Atendente digitando: `composing` (renovado pelo painel a cada ~2 s enquanto digita) mostra
   * "digitando…" ao contato; `paused` (parou, enviou, saiu) apaga. Só número QR, conversa
   * aberta e número conectado. Responde na hora.
   */
  async typing(u: AuthUser, id: string, dto: TypingDto) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id, tenantId: u.tenantId, status: { not: 'closed' }, number: { provider: 'evolution', status: 'connected' } },
      select: { numberId: true, contact: { select: { phone: true } } },
    });
    if (conv) this.numbers.setTyping(conv.numberId, conv.contact.phone, dto.state ?? 'composing');
  }

  async read(u: AuthUser, id: string) {
    const antes = await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { unreadCount: true } });
    const conv = await this.queries.markRead(u.tenantId, id);
    // abrir a conversa = ler, como no WhatsApp Web: as não lidas viram lidas no WhatsApp também
    // (docs/04-providers-whatsapp.md#leitura). Em segundo plano — não segura a abertura
    if (antes?.unreadCount) void this.markReadOnWhatsApp(conv, antes.unreadCount).catch(() => undefined);
    // abrir a conversa = estar olhando: assina o "digitando…" do contato, sem esperar o provider
    void this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { phone: true } })
      .then((c) => c && this.numbers.subscribePresence(conv.numberId, c.phone))
      .catch(() => undefined);
    return conv;
  }

  /** Só Evolution (a Meta não tem celular com contador) e só 1:1: recibo de grupo pede o participante. */
  private async markReadOnWhatsApp(conv: { id: string; numberId: string; contactId: string }, unread: number) {
    const [contact, number] = await Promise.all([
      this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { phone: true, isGroup: true } }),
      this.prisma.whatsAppNumber.findUnique({ where: { id: conv.numberId }, select: { provider: true, status: true } }),
    ]);
    if (!contact || contact.isGroup || number?.provider !== 'evolution' || number.status !== 'connected') return;
    // as recebidas por ESTE número (id de outro número não existe para ele — docs/troca-de-numero.md)
    const msgs = await this.prisma.message.findMany({
      where: { conversationId: conv.id, direction: 'in', externalId: { not: null }, OR: [{ numberId: conv.numberId }, { numberId: null }] },
      orderBy: { createdAt: 'desc' },
      take: Math.min(unread, 50),
      select: { externalId: true },
    });
    const ids = msgs.map((m) => m.externalId!).reverse();
    await this.numbers.markRead(conv.numberId, contact.phone, ids);
  }

}
