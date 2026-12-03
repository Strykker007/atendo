import { Injectable, Logger } from '@nestjs/common';
import { mencionaONumero } from './mentions';
import { Prisma } from '@prisma/client';
import type { Conversation, Message, WhatsAppNumber } from '@prisma/client';
import type { InboundMessage } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { ConversationsGateway } from './conversations.gateway';
import { ConversationsService, inicioDaEspera } from './conversations.service';
import { MESSAGE_INCLUDE, MessagePresenter } from './message-presenter';
import { SurveyRunnerService, type SurveyClaim } from '../satisfaction/survey-runner.service';
import { decidirEntrada, ehConfirmacao, naCarencia, voltandoDepoisDeEncerrado } from './reopen';
import { normalizeContactName, pushNameTrocaNome } from './contact-name';
import { conversationMode } from '../ignored-contacts/ignored-contacts';
import { rawForDb } from './slim-raw';
import { clip } from '../../common/clip';
import { channelConversation } from './channel';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { InboundEventsService } from './inbound-events.service';
import { InboundContactsService } from './inbound-contacts.service';
import { InboundSupportService, isGroupJid, mimeDoStatusCitado } from './inbound-support.service';

/**
 * Tudo que **entra** pelo provider: mensagem recebida, mensagem digitada no celular, confirmação
 * de entrega e mudança de conexão do número.
 *
 * Saiu de `ConversationsService` quando aquele arquivo passou de 800 linhas misturando entrada,
 * saída, atendimento e ficha. A divisão não é por tipo de arquivo: é pelo caminho que o dado
 * percorre. Aqui é o lado de fora falando com a gente, e é o único lugar que lida com payload
 * de provider — o resto do sistema só conhece conversa e mensagem.
 *
 * Depende de `ConversationsService` (e não o contrário): quem recebe precisa reabrir conversa e
 * apresentar mensagem; quem atende nunca precisa saber de webhook.
 */

@Injectable()
export class InboundService {
  private readonly log = new Logger(InboundService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly gateway: ConversationsGateway,
    private readonly conversations: ConversationsService,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly presenter: MessagePresenter,
    private readonly surveys: SurveyRunnerService,
    private readonly support: InboundSupportService,
    private readonly contacts: InboundContactsService,
    private readonly events: InboundEventsService,
  ) {}

  /** Download da mídia falhou de vez: registra para a UI não ficar em "carregando". */
  async mediaFailed(messageId: string, tenantId: string, reason: string) {
    const m = await this.prisma.message.update({ where: { id: messageId }, data: { error: `Mídia indisponível: ${reason}`.slice(0, 200) }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.presenter.present(m));
  }

  /** Chamado pelo worker depois de baixar a mídia recebida. */
  async attachMedia(messageId: string, tenantId: string, key: string, mimeType: string, fileName?: string) {
    const m = await this.prisma.message.update({ where: { id: messageId }, data: { mediaUrl: key, mediaMime: mimeType, mediaName: fileName }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.presenter.present(m));
  }

  /** Chamado pelo worker depois de guardar a foto/vídeo do status que o contato respondeu. */
  async attachQuotedMedia(messageId: string, tenantId: string, key: string, mimeType: string) {
    const m = await this.prisma.message.update({ where: { id: messageId }, data: { quotedMediaUrl: key, quotedMediaMime: mimeType }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.presenter.present(m));
  }

  /** Não deu para guardar nem a mídia nem a miniatura do status: tira o "carregando" da tela. */
  async quotedMediaFailed(messageId: string, tenantId: string) {
    const m = await this.prisma.message.update({ where: { id: messageId }, data: { quotedMediaMime: null }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.presenter.present(m));
  }

  // ---------- inbound (worker) ----------

  async ingestInbound(number: WhatsAppNumber, msg: InboundMessage): Promise<{ message: Message; conversation: Conversation; isNew: boolean; isNewContact: boolean; returningAfterClosed: boolean; hoursSinceLastMessage: number | null; fromMe?: boolean; /** confirmação na carência do encerramento: não reabriu e não aciona automação */ quiet?: boolean; /** contato isento: não aciona gatilho nem boas-vindas, mas a resposta vai ao fluxo que alguém iniciou nesta conversa (docs/contatos-isentos.md) */ exemptRunOnly?: boolean; /** resposta da pesquisa de satisfação: o processor manda o próximo passo */ survey?: SurveyClaim } | null> {
    // idempotência: o mesmo webhook pode chegar duas vezes. É também o que descarta o eco do
    // que o PAINEL enviou: aquela mensagem já está no banco com este externalId.
    // Por NÚMERO: quando um número nosso fala com outro, o WhatsApp usa o mesmo id nos dois
    // lados — a saída de um não pode descartar a entrada do outro (docs/06-modelo-de-dados.md).
    const exists = await this.prisma.message.findFirst({ where: { numberId: number.id, externalId: msg.externalId }, select: { id: true } });
    if (exists) return null;

    // digitada no celular do cliente, não no painel: entra como enviada
    if (msg.fromMe) return this.ingestFromDevice(number, msg);
    // chegou mensagem de cliente: se o número estava marcado "parou de receber", já voltou
    if (number.receiveStalledAt) await this.events.voltouAReceber(number.id, number.tenantId);

    let contact = await this.contacts.findContact(number.tenantId, msg.from)
      ?? (isGroupJid(msg.from) ? await this.contacts.createGroupContact(number, msg.from) : await this.contacts.createContact(number, msg.from, msg.contactName));
    if (msg.contactName) contact = await this.contacts.restaurarAgenda(number.tenantId, contact, msg.contactName);
    // o pushName só troca nome que também veio do WhatsApp (ou contato ainda sem nome): nome da
    // ficha ou da agenda não pode ser desfeito pela próxima mensagem do cliente
    if (pushNameTrocaNome(contact, msg.contactName)) {
      contact = await this.prisma.contact.update({ where: { id: contact.id }, data: { name: normalizeContactName(msg.contactName), nameSource: 'whatsapp' } });
    }

    // A conversa com esta pessoa neste número é UMA só, encerrada ou não (ver reopen.ts).
    // Encerrada, ela volta para a fila; o que começa de novo é o atendimento, não a conversa.
    // Número que é (ou foi) canal de envio de uma conversa do contato: é ela (docs/troca-de-numero.md)
    let conversation = (await channelConversation(this.prisma, number, contact.id, { tenantId: number.tenantId }))
      ?? (await this.prisma.conversation.findFirst({
        where: { numberId: number.id, contactId: contact.id },
        orderBy: { lastMessageAt: 'desc' },
      }));
    const origin = this.support.originOf(msg.referral);
    // contexto para os fluxos padrão do cliente: é a primeira vez desta pessoa, ou ela
    // está voltando depois de um atendimento encerrado?
    const anterior = await this.prisma.conversation.findFirst({
      where: { tenantId: number.tenantId, contactId: contact.id },
      orderBy: { lastMessageAt: 'desc' },
      select: { id: true, status: true, lastMessageAt: true },
    });
    const isNewContact = !anterior;
    const decisao = decidirEntrada(conversation ? { id: conversation.id, status: conversation.status } : null);
    const returningAfterClosed = voltandoDepoisDeEncerrado(decisao, anterior?.status);
    const hoursSinceLastMessage = anterior?.lastMessageAt
      ? (msg.timestamp.getTime() - anterior.lastMessageAt.getTime()) / 3_600_000
      : null;
    // "ok"/"obrigada"/figurinha logo depois de encerrar: entra no histórico e a conversa
    // continua encerrada (reopen.ts → CLOSE_GRACE_MS). Fluxo esperando resposta (pesquisa de
    // satisfação do encerramento) fica de fora: aquela resposta é dele.
    // resposta da pesquisa de satisfação do encerramento: entra no histórico sem reabrir
    // (docs/pesquisa-de-satisfacao.md). Não sendo resposta, a pesquisa sai do caminho e segue normal.
    // grupo nas conversas é sempre chat livre (docs/grupos.md#grupos-nas-conversas): não reabre,
    // não entra na fila, não marca espera. Contato isento (docs/contatos-isentos.md) segue a fila
    // como qualquer atendimento — Aguardando, Atendendo, Encerrado — e só fica fora dos relatórios
    // (`ticketExempt`); dos dois, nenhum aciona automação nem pesquisa
    // conversa livre: grupo, ou contato isento marcado "Conversa livre" (docs/contatos-isentos.md#conversa-livre)
    const { modo, freeReported } = contact.isGroup ? { modo: 'free' as const, freeReported: false } : await conversationMode(this.prisma, number.tenantId, contact.phone, number.id);
    const livre = modo === 'free';
    const isento = modo !== 'none';
    const pesquisa = !isento && decisao.acao === 'reabrir' ? await this.surveys.claim(conversation!.id, { type: msg.type, text: msg.text, interactiveReplyId: msg.interactiveReplyId }, msg.timestamp) : null;
    const quieta = livre || !!pesquisa || (decisao.acao === 'reabrir' && naCarencia(conversation!.closedAt, msg.timestamp) && ehConfirmacao({ type: msg.type, text: msg.text })
      && !(await this.prisma.flowRun.findFirst({ where: { conversationId: conversation!.id, status: { in: ['running', 'waiting'] } }, select: { id: true } })));
    if (decisao.acao === 'reabrir' && !quieta) {
      // atendimento novo na mesma conversa: volta para a fila, sem dono e sem o desfecho do
      // atendimento anterior — aquele já está congelado no histórico (conversation_events)
      conversation = await this.lifecycle.setStatusSystem(conversation!.id, 'waiting');
    }
    if (conversation && (conversation.ticketExempt !== isento || conversation.freeReported !== freeReported)) conversation = await this.support.aplicarIsencao(conversation, isento, livre, freeReported);
    // "em atendimento" sem dono (legado da resposta pelo celular): ninguém a via — volta para a fila
    if (conversation && !livre && conversation.status === 'in_progress' && !conversation.assigneeId) {
      conversation = await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'waiting' } });
    }
    if (conversation && livre && (conversation.status !== 'in_progress' || conversation.assigneeId)) {
      // conversa livre fica sempre "aberta" e sem dono: qualquer um da equipe responde
      conversation = await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'in_progress', assigneeId: null } });
    }
    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: { tenantId: number.tenantId, numberId: number.id, contactId: contact.id, status: livre ? 'in_progress' : 'waiting', ticketExempt: isento, freeReported, origin, originData: msg.referral ? (msg.referral as unknown as Prisma.InputJsonValue) : undefined },
      });
      if (origin === 'ad') await this.support.autoTagAd(conversation.id, number.tenantId, msg.referral?.headline);
    } else if (msg.referral && conversation.origin === 'organic') {
      // referral pode chegar numa mensagem posterior (contato clicou no anúncio já com conversa aberta)
      conversation = await this.prisma.conversation.update({ where: { id: conversation.id }, data: { origin, originData: msg.referral as unknown as Prisma.InputJsonValue } });
      if (origin === 'ad') await this.support.autoTagAd(conversation.id, number.tenantId, msg.referral?.headline);
    }
    conversation = await this.support.departamentoDoNumero(conversation, number);

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        numberId: number.id,
        direction: 'in',
        type: msg.type,
        status: 'delivered',
        ...this.support.conteudo(msg),
        senderName: msg.group?.senderName,
        senderPhone: msg.group?.senderPhone,
        // grupo: alguém marcou o número com @ — botão "@" do chat (docs/grupos.md#menções)
        mentionsMe: mencionaONumero(msg.mentions, number),
        externalId: msg.externalId,
        quotedId: msg.quotedExternalId,
        quotedMessageId: await this.support.resolveQuoted(number.id, msg.quotedExternalId),
        quotedPreview: msg.quotedPreview,
        quotedFromStatus: msg.quotedFromStatus ?? false,
        quotedMediaMime: mimeDoStatusCitado(msg),
        // guarda o payload do provider + o id da opção já traduzido: é assim que o motor de
        // fluxos e os lembretes sabem em qual botão o contato tocou, sem conhecer Meta/Evolution
        raw: rawForDb({ ...(msg.raw as object), ...(msg.interactiveReplyId ? { interactiveReplyId: msg.interactiveReplyId } : {}) }),
        createdAt: msg.timestamp,
      },
      include: MESSAGE_INCLUDE,
    });

    const antesDaMensagem = conversation;
    conversation = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastInboundAt: msg.timestamp,
        lastMessageAt: msg.timestamp,
        // encerrada (confirmação na carência): ninguém está esperando resposta
        ...(!quieta && { awaitingSince: inicioDaEspera(conversation.awaitingSince, msg.timestamp) }),
        lastMessagePreview: msg.group?.senderName ? clip(`${msg.group.senderName}: ${this.support.previa(msg)}`, 120) : this.support.previa(msg),
        lastMessageDirection: 'in',
        unreadCount: { increment: 1 },
        // o contato voltou a falar: agora é ele quem espera, o selo "respondida pelo celular" sai
        deviceReplyAt: null,
      },
    });
    // conversa que já trocou de número: a janela do canal anda, ou o canal segue o número por onde
    // o contato escreveu (docs/troca-de-numero.md). Nunca trocou: não faz nada
    if (antesDaMensagem.channelChangedAt) await this.conversations.followInboundChannel(antesDaMensagem, number.id, msg.timestamp);

    await this.usage.record({
      tenantId: number.tenantId,
      numberId: number.id,
      messageId: message.id,
      provider: number.provider,
      direction: 'in',
      billingCategory: number.provider === 'meta' ? 'service' : 'unofficial',
      contactId: contact.id,
    });

    this.gateway.emitMessage(number.tenantId, this.presenter.present(message));
    this.gateway.emitConversation(number.tenantId, conversation);
    // quieta: nada de fluxo, boas-vindas nem agenda — é só o "ok" de quem já foi atendido.
    // Contato isento também não aciona automação, mas entra na fila (acima) como atendimento.
    // Exceção: fluxo que um atendente iniciou nesta conversa recebe a resposta (`exemptRunOnly`)
    return { message, conversation, isNew: decisao.acao === 'criar', isNewContact, returningAfterClosed: returningAfterClosed && !quieta && !isento, hoursSinceLastMessage, quiet: quieta || isento, exemptRunOnly: isento && !quieta, ...(pesquisa && { survey: pesquisa }) };
  }

  /**
   * Mensagem que o cliente mandou pelo CELULAR dele, não pelo painel.
   *
   * O WhatsApp entrega o mesmo evento das recebidas, só que marcado. Ignorá-las — como era
   * feito — deixava o painel com metade da conversa: aparecia o que o contato escreveu e
   * sumia o que o cliente respondeu do aparelho.
   *
   * Entra como mensagem enviada, sem autor (ninguém a escreveu no painel), e **sem acionar
   * automação**: disparar um fluxo por causa de algo que o próprio cliente escreveu seria o
   * robô respondendo ao dono do número.
   */
  private async ingestFromDevice(number: WhatsAppNumber, msg: InboundMessage) {
    // digitada no celular num grupo: é o único lugar onde o WhatsApp revela o @lid do próprio
    // número, e as menções em grupo chegam por @lid (docs/grupos.md#menções)
    if (msg.ownLid && msg.ownLid !== number.waLid) {
      await this.prisma.whatsAppNumber.update({ where: { id: number.id }, data: { waLid: msg.ownLid } }).catch(() => undefined);
      number.waLid = msg.ownLid;
    }
    // sem pushName: o desta mensagem é de quem a enviou (o dono do número), não do contato.
    // Nome só da agenda; senão chega na primeira mensagem que o contato mandar.
    const contact = await this.contacts.findContact(number.tenantId, msg.from)
      ?? (isGroupJid(msg.from) ? await this.contacts.createGroupContact(number, msg.from) : await this.contacts.createContact(number, msg.from));

    // mesma regra da entrada: uma conversa por pessoa neste número (ver reopen.ts), contando o canal
    let conversation = (await channelConversation(this.prisma, number, contact.id, { tenantId: number.tenantId }))
      ?? (await this.prisma.conversation.findFirst({
        where: { numberId: number.id, contactId: contact.id },
        orderBy: { lastMessageAt: 'desc' },
      }));
    // conversa iniciada do celular: precisa existir no painel, senão a resposta do contato
    // abriria outra e o histórico nasceria partido
    const isNew = !conversation;
    // Eco do que o PAINEL acabou de enviar, chegando antes de a fila gravar o id do provider
    // (a mensagem sai depois do "digitando…" simulado, e o WhatsApp devolve o eco na hora):
    // sem isto ela entrava de novo como "do celular" — duplicada — e reabria a conversa.
    if (conversation) {
      const ecoDoPainel = await this.prisma.message.findFirst({
        where: { conversationId: conversation.id, direction: 'out', externalId: null, type: msg.type, createdAt: { gte: new Date(msg.timestamp.getTime() - 5 * 60_000) }, ...(msg.text ? { text: msg.text } : {}) },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (ecoDoPainel) {
        await this.prisma.message.update({ where: { id: ecoDoPainel.id }, data: { externalId: msg.externalId } }).catch(() => undefined);
        return null;
      }
    }
    // O celular não diz QUEM da equipe escreveu. Atendimento com dono continua com o dono; sem
    // dono, vai para Aguardando com o selo "Respondida pelo celular" (`deviceReplyAt`) para
    // alguém assumir. "Em atendimento" sem dono não pode existir: o atendente só vê na aba dele
    // o que é dele, e a conversa sumia para todo mundo menos o gerente (docs/06-modelo-de-dados.md).
    // Encerrada: falar de novo começa outro atendimento, sempre sem dono (Aguardando + selo). Exceção: a despedida
    // pelo celular logo depois de encerrar ("eu que agradeço", "atendimento finalizado ✅") entra
    // no histórico sem reabrir (carência, reopen.ts).
    // grupo: chat livre, sem reabrir atendimento; contato isento segue a regra comum (docs/contatos-isentos.md)
    // conversa livre: grupo, ou contato isento marcado "Conversa livre" (docs/contatos-isentos.md#conversa-livre)
    const { modo, freeReported } = contact.isGroup ? { modo: 'free' as const, freeReported: false } : await conversationMode(this.prisma, number.tenantId, contact.phone, number.id);
    const livre = modo === 'free';
    const isento = modo !== 'none';
    if (conversation && (conversation.ticketExempt !== isento || conversation.freeReported !== freeReported)) conversation = await this.support.aplicarIsencao(conversation, isento, livre, freeReported);
    if (livre && conversation && (conversation.status !== 'in_progress' || conversation.assigneeId)) conversation = await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'in_progress', assigneeId: null } });
    // encerrada e respondida pelo celular: atendimento novo, vai para Aguardando sem dono (com o selo
    // abaixo). Antes voltava para o último atendente, inclusive desativado (16/11/2026)
    else if (conversation?.status === 'closed' && !naCarencia(conversation.closedAt, msg.timestamp)) conversation = await this.lifecycle.setStatusSystem(conversation.id, 'waiting');
    else if (!livre && conversation?.status === 'in_progress' && !conversation.assigneeId) conversation = await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'waiting' } });
    conversation ??= await this.prisma.conversation.create({
      data: { tenantId: number.tenantId, numberId: number.id, contactId: contact.id, status: livre ? 'in_progress' : 'waiting', ticketExempt: isento, freeReported },
    });
    conversation = await this.support.departamentoDoNumero(conversation, number);
    const semDono = !livre && conversation.status === 'waiting';

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        numberId: number.id,
        direction: 'out',
        type: msg.type,
        status: 'sent',
        ...this.support.conteudo(msg),
        externalId: msg.externalId,
        quotedId: msg.quotedExternalId,
        quotedMessageId: await this.support.resolveQuoted(number.id, msg.quotedExternalId),
        quotedPreview: msg.quotedPreview,
        quotedFromStatus: msg.quotedFromStatus ?? false,
        quotedMediaMime: mimeDoStatusCitado(msg),
        raw: rawForDb(msg.raw),
        createdAt: msg.timestamp,
      },
      include: MESSAGE_INCLUDE,
    });

    // nada de lastInboundAt nem de não-lidas: quem falou foi o cliente, não o contato.
    // Mexer em lastInboundAt ainda reabriria a janela de 24h da Meta sem o contato ter escrito.
    conversation = await this.prisma.conversation.update({
      where: { id: conversation.id },
      // respondeu pelo celular também é resposta: a espera acabou
      data: { lastMessageAt: msg.timestamp, lastMessagePreview: this.support.previa(msg), lastMessageDirection: 'out', awaitingSince: null, ...(semDono && { deviceReplyAt: msg.timestamp }) },
    });

    await this.usage.record({
      tenantId: number.tenantId,
      numberId: number.id,
      messageId: message.id,
      provider: number.provider,
      direction: 'out',
      billingCategory: number.provider === 'meta' ? 'service' : 'unofficial',
      contactId: contact.id,
    });

    this.gateway.emitMessage(number.tenantId, this.presenter.present(message));
    this.gateway.emitConversation(number.tenantId, conversation);
    return { message, conversation, isNew, isNewContact: false, returningAfterClosed: false, hoursSinceLastMessage: null, fromMe: true };
  }

  // ---------- outbound (API) ----------
}
