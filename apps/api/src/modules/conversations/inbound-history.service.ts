import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { GAP_RECOVERY_DELAYS_MS, QUEUE_GAP_RECOVERY, type GapRecoveryJob } from '../whatsapp/queues';
import type { WhatsAppNumber } from '@prisma/client';
import type { InboundMessage } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { ConversationsGateway } from './conversations.gateway';
import { ConversationsService } from './conversations.service';
import { MESSAGE_INCLUDE, MessagePresenter } from './message-presenter';
import { planoDaRecuperacao } from './gap-recovery-plan';
import { conversationMode } from '../ignored-contacts/ignored-contacts';
import { rawForDb } from './slim-raw';
import { channelConversation } from './channel';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { InboundContactsService } from './inbound-contacts.service';
import { InboundSupportService, isGroupJid } from './inbound-support.service';

/**
 * Histórico vindo do provider: importar, completar conversa antiga e recuperar o buraco de
 * quando o número ficou fora. Saiu do InboundService (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class InboundHistoryService {
  private readonly log = new Logger(InboundHistoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly gateway: ConversationsGateway,
    private readonly conversations: ConversationsService,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly presenter: MessagePresenter,
    private readonly support: InboundSupportService,
    private readonly contacts: InboundContactsService,
    @InjectQueue(QUEUE_GAP_RECOVERY) private readonly gapRecovery: Queue<GapRecoveryJob>,
  ) {}

  /**
   * Grava mensagens antigas vindas do histórico do provider (docs/historico-de-mensagens.md).
   *
   * Não é tráfego novo, então de propósito **não** passa por nada do caminho do webhook: sem
   * `UsageService.record` (não foi enviada nem recebida agora — cobrar seria faturar o passado),
   * sem fluxo/automação, sem mexer em não-lidas, espera, prévia ou status da conversa, sem
   * socket (quem pediu recebe na resposta). Duplicata é descartada pelo `externalId`, que é
   * único por número: a mesma mensagem nunca entra duas vezes, nem com duas abas sincronizando juntas
   * (ver `ingestInbound`). Devolve os ids das que têm mídia — o download vai para uma fila, fora da requisição.
   */
  async importHistory(conversation: { id: string; tenantId: string; numberId: string }, msgs: InboundMessage[]) {
    if (!msgs.length) return { imported: 0, withMedia: [] as string[] };
    const ja = await this.prisma.message.findMany({ where: { numberId: conversation.numberId, externalId: { in: msgs.map((m) => m.externalId) } }, select: { externalId: true } });
    const existentes = new Set(ja.map((m) => m.externalId));
    // da mais antiga para a mais nova: `queueSeq` crescente desempata o mesmo segundo na ordem certa
    const novas = msgs.filter((m) => !existentes.has(m.externalId)).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    if (!novas.length) return { imported: 0, withMedia: [] };

    const { ids, data } = await this.linhasDoHistorico(conversation, novas, true);
    const r = await this.prisma.message.createMany({ data, skipDuplicates: true });
    return { imported: r.count, withMedia: novas.filter((m) => m.media).map((m) => ids.get(m.externalId)!) };
  }

  /**
   * Histórico do aplicativo WhatsApp Business que a Meta manda na coexistência (até 6 meses,
   * docs/meta-cadastro-incorporado.md#coexistência). Igual ao `importHistory` — sem cobrança, sem
   * fluxo, sem não-lidas, sem socket —, mas por número: cria contato e conversa quando faltam, e a
   * conversa nova nasce **encerrada** (é passado; a próxima mensagem do contato abre o atendimento).
   */
  async importBackfill(number: WhatsAppNumber, msgs: InboundMessage[]) {
    const porContato = new Map<string, InboundMessage[]>();
    for (const m of msgs) {
      if (!m.from || isGroupJid(m.from)) continue;
      porContato.set(m.from, [...(porContato.get(m.from) ?? []), m]);
    }
    let imported = 0;
    for (const [phone, lista] of porContato) {
      const nome = lista.find((m) => !m.fromMe && m.contactName)?.contactName;
      const contact = (await this.contacts.findContact(number.tenantId, phone)) ?? (await this.contacts.createContact(number, phone, nome));
      const ultima = lista.reduce((a, b) => (a.timestamp > b.timestamp ? a : b)).timestamp;
      const conversation = (await channelConversation(this.prisma, number, contact.id, { tenantId: number.tenantId }))
        ?? (await this.prisma.conversation.findFirst({ where: { numberId: number.id, contactId: contact.id }, orderBy: { lastMessageAt: 'desc' } }))
        ?? (await this.prisma.conversation.create({ data: { tenantId: number.tenantId, numberId: number.id, contactId: contact.id, status: 'closed', lastMessageAt: ultima } }));
      const r = await this.importHistory({ id: conversation.id, tenantId: number.tenantId, numberId: number.id }, lista);
      imported += r.imported;
    }
    return imported;
  }

  /**
   * Mensagens que o WhatsApp não entregou ao vivo — número "surdo" ou fora do ar — e que só
   * apareceram no provider depois (lote de histórico do QR; docs/historico-de-mensagens.md#recuperação).
   *
   * "Histórico + alerta": entram no lugar certo da conversa como tráfego real (`imported = false`,
   * ledger de uso), a conversa só se mexe se a recuperada for a mais nova (`planoDaRecuperacao`) e
   * **nada** de fluxo/automação — resposta automática meia hora depois seria pior que nenhuma.
   * Idempotente: o que já está no banco (inclusive apagado no painel) é ignorado pelo `externalId`.
   */
  async recoverGap(number: WhatsAppNumber, msgs: InboundMessage[]) {
    const out = { recovered: 0, conversations: 0, withMedia: [] as string[] };
    const unicas = [...new Map(msgs.map((m) => [m.externalId, m])).values()];
    const existentes = new Set<string>();
    for (let i = 0; i < unicas.length; i += 500) {
      const ja = await this.prisma.message.findMany({ where: { numberId: number.id, externalId: { in: unicas.slice(i, i + 500).map((m) => m.externalId) } }, select: { externalId: true } });
      for (const m of ja) existentes.add(m.externalId!);
    }
    const porContato = new Map<string, InboundMessage[]>();
    for (const m of unicas) {
      if (existentes.has(m.externalId)) continue;
      porContato.set(m.from, [...(porContato.get(m.from) ?? []), m]);
    }
    for (const [phone, lista] of porContato) {
      lista.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
      const r = await this.recuperarDoContato(number, phone, lista);
      if (!r) continue;
      out.recovered += r.recovered;
      out.conversations++;
      out.withMedia.push(...r.withMedia);
    }
    return out;
  }

  private async recuperarDoContato(number: WhatsAppNumber, phone: string, msgs: InboundMessage[]) {
    const nome = msgs.find((m) => !m.fromMe && m.contactName)?.contactName;
    const contact = await this.contacts.findContact(number.tenantId, phone)
      ?? (isGroupJid(phone) ? await this.contacts.createGroupContact(number, phone) : await this.contacts.createContact(number, phone, nome));
    let conversation = (await channelConversation(this.prisma, number, contact.id, { tenantId: number.tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { numberId: number.id, contactId: contact.id }, orderBy: { lastMessageAt: 'desc' } }));

    if (conversation) {
      // histórico limpo no painel: o que veio antes da limpeza não volta
      const limpo = await this.prisma.conversationEvent.findFirst({ where: { conversationId: conversation.id, type: 'history_cleared' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      if (limpo) msgs = msgs.filter((m) => m.timestamp > limpo.createdAt);
      // enviada pelo PAINEL cujo id do provider nunca chegou (eco perdido): liga em vez de duplicar
      const ligadas = new Set<string>();
      for (const m of msgs.filter((x) => x.fromMe)) {
        const eco = await this.prisma.message.findFirst({
          where: { conversationId: conversation.id, direction: 'out', externalId: null, type: m.type, createdAt: { gte: new Date(m.timestamp.getTime() - 5 * 60_000), lte: new Date(m.timestamp.getTime() + 5 * 60_000) }, ...(m.text ? { text: m.text } : {}) },
          select: { id: true },
        });
        if (!eco) continue;
        await this.prisma.message.update({ where: { id: eco.id }, data: { externalId: m.externalId } }).catch(() => undefined);
        ligadas.add(m.externalId);
      }
      msgs = msgs.filter((m) => !ligadas.has(m.externalId));
    }
    if (!msgs.length) return null;

    // conversa livre: grupo, ou contato isento marcado "Conversa livre" (docs/contatos-isentos.md#conversa-livre)
    const { modo, freeReported } = contact.isGroup ? { modo: 'free' as const, freeReported: false } : await conversationMode(this.prisma, number.tenantId, contact.phone, number.id);
    const livre = modo === 'free';
    const isento = modo !== 'none';
    const plano = planoDaRecuperacao(conversation, livre, msgs);
    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: { tenantId: number.tenantId, numberId: number.id, contactId: contact.id, status: plano.status ?? 'waiting', ticketExempt: isento, freeReported },
      });
    } else if (plano.status && plano.status !== conversation.status) {
      // chat livre (grupo) fica sempre aberto e sem dono; o resto reabre como a entrada ao vivo
      conversation = livre
        ? await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: 'in_progress', assigneeId: null } })
        : await this.lifecycle.setStatusSystem(conversation.id, plano.status);
    }
    conversation = await this.support.departamentoDoNumero(conversation, number);

    const { ids, data } = await this.linhasDoHistorico({ id: conversation.id, numberId: number.id }, msgs, false);
    await this.prisma.message.createMany({ data, skipDuplicates: true });
    // só as que entraram de fato (uma rodada paralela pode ter gravado alguma antes)
    const criadas = await this.prisma.message.findMany({ where: { id: { in: [...ids.values()] } }, include: MESSAGE_INCLUDE, orderBy: { createdAt: 'asc' } });
    if (!criadas.length) return null;

    const ultima = plano.ultima !== undefined ? msgs[plano.ultima] : undefined;
    const antesDaRecuperacao = conversation;
    conversation = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        ...(plano.lastInboundAt && { lastInboundAt: plano.lastInboundAt }),
        ...(ultima && { lastMessageAt: ultima.timestamp, lastMessagePreview: this.support.previa(ultima), lastMessageDirection: ultima.fromMe ? 'out' : 'in' }),
        ...(plano.unreadIncrement && { unreadCount: { increment: plano.unreadIncrement } }),
        ...(plano.awaitingSince !== undefined && { awaitingSince: plano.awaitingSince }),
      },
    });
    // mesma regra da entrada ao vivo para o canal de envio (docs/troca-de-numero.md)
    if (antesDaRecuperacao.channelChangedAt && plano.lastInboundAt) await this.conversations.followInboundChannel(antesDaRecuperacao, number.id, plano.lastInboundAt);

    for (const m of criadas) {
      await this.usage.record({
        tenantId: number.tenantId,
        numberId: number.id,
        messageId: m.id,
        provider: number.provider,
        direction: m.direction,
        billingCategory: number.provider === 'meta' ? 'service' : 'unofficial',
        contactId: contact.id,
      });
      this.gateway.emitMessage(number.tenantId, this.presenter.present(m));
    }
    this.gateway.emitConversation(number.tenantId, conversation);
    const comMidia = new Set<string>(msgs.filter((m) => m.media).map((m) => ids.get(m.externalId)!));
    return { recovered: criadas.length, withMedia: criadas.filter((m) => comMidia.has(m.id)).map((m) => m.id) };
  }

  /**
   * Linhas de `messages` para mensagens que chegam fora do webhook (histórico antigo ou recuperação),
   * em ordem. A citada pode estar no próprio lote ou já no banco (do número); fora disso fica só o
   * quotedId/preview. `imported`: anterior à conversa no painel (fora dos relatórios) — a recuperada
   * é tráfego de verdade e entra com `false`.
   */
  private async linhasDoHistorico(conversation: { id: string; numberId: string }, novas: InboundMessage[], imported: boolean) {
    const ids = new Map(novas.map((m) => [m.externalId, randomUUID()]));
    const fora = [...new Set(novas.map((m) => m.quotedExternalId).filter((q): q is string => !!q && !ids.has(q)))];
    const citadas = fora.length
      ? new Map((await this.prisma.message.findMany({ where: { numberId: conversation.numberId, externalId: { in: fora } }, select: { id: true, externalId: true } })).map((m) => [m.externalId!, m.id]))
      : new Map<string, string>();
    const data = novas.map((m) => ({
      id: ids.get(m.externalId)!,
      conversationId: conversation.id,
      numberId: conversation.numberId,
      direction: m.fromMe ? ('out' as const) : ('in' as const),
      type: m.type,
      // já foi entregue; `sent` sem recibo faria o alarme de recebimento parado (receive-stall) disparar
      status: 'delivered' as const,
      ...this.support.conteudo(m),
      externalId: m.externalId,
      quotedId: m.quotedExternalId,
      quotedMessageId: m.quotedExternalId ? ids.get(m.quotedExternalId) ?? citadas.get(m.quotedExternalId) ?? null : null,
      quotedPreview: m.quotedPreview,
      quotedFromStatus: m.quotedFromStatus ?? false,
      // mídia de status citado não é buscada: o story antigo já sumiu do WhatsApp
      raw: rawForDb(m.raw),
      imported,
      createdAt: m.timestamp,
    }));
    return { ids, data };
  }

  /**
   * Agenda a recuperação do que o número pode não ter recebido (whatsapp/gap-recovery.ts). Uma
   * rodada por minuto no máximo: reconexões seguidas não empilham buscas iguais.
   */
  async agendarRecuperacao(numberId: string) {
    const minuto = Math.floor(Date.now() / 60_000);
    await Promise.all(GAP_RECOVERY_DELAYS_MS.map((delay, i) =>
      this.gapRecovery.add('recover', { numberId }, { delay, jobId: `gap-${numberId}-${minuto}-${i}` }),
    )).catch((err) => this.log.warn(`recuperação do número ${numberId} não agendada: ${err instanceof Error ? err.message : err}`));
  }
}
