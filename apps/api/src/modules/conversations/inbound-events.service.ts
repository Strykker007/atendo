import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUE_OUTBOUND, type OutboundJob } from '../whatsapp/queues';
import { resumeNumber } from '../whatsapp/send-queue';
import { Prisma } from '@prisma/client';
import type { Contact, WhatsAppNumber } from '@prisma/client';
import type { InboundEdit, InboundPresence, InboundReaction, StatusUpdate, NumberStatus } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { inicioDaEspera } from './conversations.service';
import { MESSAGE_INCLUDE, MessagePresenter } from './message-presenter';
import { MessageActionsService } from './message-actions.service';
import { planRemoval } from '../whatsapp/number-removal';
import { DEFINITIVE_CLOSE } from '../whatsapp/connection-events';
import { decifrarEdicao, jidsDaOriginal, segredoDaOriginal } from '../whatsapp/providers/evolution-edit-crypto';
import { warmupStartOnPair } from '../whatsapp/number-warmup';
import { conversationMode } from '../ignored-contacts/ignored-contacts';
import { phoneVariants } from './phone-variants';
import type { GroupEventPerson, InboundCall, InboundGroupEvent } from '../whatsapp/providers/provider.interface';
import { acaoDoEvento, chaveDoEvento, telefoneLegivel, textoDoEvento } from './group-event';
import { callExternalId, desfechoDaLigacao, ficouSemResposta, textoDaLigacao, type CallContent } from './call-record';
import { channelConversation } from './channel';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { InboundHistoryService } from './inbound-history.service';
import { InboundContactsService } from './inbound-contacts.service';
import { InboundSupportService } from './inbound-support.service';

/**
 * Eventos do provider que não são mensagem nova: status de entrega/leitura, reação, edição,
 * presença, ligação, entrada/saída de grupo e queda/volta da conexão. Saiu do InboundService
 * (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class InboundEventsService {
  private readonly log = new Logger(InboundEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly lifecycle: ConversationLifecycleService,
    private readonly presenter: MessagePresenter,
    private readonly messageActions: MessageActionsService,
    private readonly support: InboundSupportService,
    private readonly contacts: InboundContactsService,
    private readonly history: InboundHistoryService,
    @InjectQueue(QUEUE_OUTBOUND) private readonly outbound: Queue<OutboundJob>,
  ) {}

  /** `numberId`: número que recebeu o recibo — a saída de um número nosso e a entrada do outro têm o mesmo `externalId`. */
  async applyStatus(st: StatusUpdate, numberId?: string) {
    const m = await this.prisma.message.findFirst({ where: { externalId: st.externalId, ...(numberId && { numberId }) }, include: { conversation: { select: { tenantId: true } } } });
    if (!m) return;
    const order = ['pending', 'sent', 'delivered', 'read', 'failed'];
    if (order.indexOf(st.status) <= order.indexOf(m.status) && st.status !== 'failed') return; // não regride
    if (st.status === 'failed' && (m.status === 'delivered' || m.status === 'read')) return; // já chegou: erro tardio é ruído
    const updated = await this.prisma.message.update({ where: { id: m.id }, data: { status: st.status, error: st.error }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(m.conversation.tenantId, this.presenter.present(updated));
    // confirmação de entrega também é sinal de vida do recebimento
    if (m.direction === 'out' && m.numberId && (st.status === 'delivered' || st.status === 'read')) await this.voltouAReceber(m.numberId, m.conversation.tenantId);
    if (m.direction === 'in' && st.status === 'read') await this.lidaNoCelular(m.conversationId, m.conversation.tenantId, m.createdAt);
  }

  /**
   * Número marcado "parou de receber" (whatsapp/receive-stall.ts) deu sinal de vida: desmarca na
   * hora, sem esperar o health check de 5 min — o aviso vermelho some assim que resolve.
   */
  async voltouAReceber(numberId: string, tenantId: string) {
    const res = await this.prisma.whatsAppNumber.updateMany({ where: { id: numberId, receiveStalledAt: { not: null } }, data: { receiveStalledAt: null } });
    if (!res.count) return;
    await this.history.agendarRecuperacao(numberId);
    const n = await this.prisma.whatsAppNumber.findUnique({ where: { id: numberId }, select: { id: true, status: true } });
    if (n) this.gateway.emitNumber(tenantId, n);
  }

  /**
   * "Lida" numa mensagem RECEBIDA só vem de um lugar: o próprio cliente abriu a conversa no
   * celular (Evolution repassa o recibo do aparelho; a Meta não manda). O que ele leu no
   * aparelho não é mais não lido no painel: sobra só o que chegou depois dela.
   * Só diminui — o recibo pode chegar atrasado, depois de mensagens novas.
   */
  private async lidaNoCelular(conversationId: string, tenantId: string, ate: Date) {
    const depois = await this.prisma.message.count({ where: { conversationId, direction: 'in', createdAt: { gt: ate } } });
    const res = await this.prisma.conversation.updateMany({ where: { id: conversationId, tenantId, unreadCount: { gt: depois } }, data: { unreadCount: depois } });
    if (!res.count) return;
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (conv) this.gateway.emitConversation(tenantId, conv);
  }

  /**
   * Reação a uma mensagem. Antes ela entrava como mensagem nova ("[unknown]" citando a reagida);
   * agora só marca a reagida (regras em `ConversationsService.setReaction`). Reação a algo que
   * não está no banco é descartada.
   */
  async applyReaction(number: WhatsAppNumber, r: InboundReaction) {
    // filtra pelo número: o mesmo externalId existe nos dois lados quando um número nosso fala com outro
    const m = await this.prisma.message.findFirst({ where: { numberId: number.id, externalId: r.targetExternalId }, select: { id: true } });
    if (!m) return;
    await this.messageActions.setReaction(number.tenantId, m.id, { fromMe: r.fromMe, emoji: r.emoji, at: r.timestamp });
  }

  /**
   * Mensagem editada no celular: troca o texto da original. Edição de algo que não está no
   * banco é descartada — virar mensagem nova seria a bolha solta que o WhatsApp não mostra.
   */
  async applyEdit(number: WhatsAppNumber, e: InboundEdit) {
    // filtra pelo número: o mesmo externalId existe nos dois lados quando um número nosso fala com outro
    const m = await this.prisma.message.findFirst({ where: { numberId: number.id, externalId: e.targetExternalId }, select: { id: true, raw: true, text: true, editedAt: true } });
    if (!m) return;
    let text = e.text;
    if (!text && e.encrypted) {
      // formato novo: cifrada com o `messageSecret` da original, que está no `raw` dela
      const secret = segredoDaOriginal(m.raw);
      text = (secret && decifrarEdicao(secret, e.targetExternalId, e.encrypted, [...jidsDaOriginal(m.raw), `${number.phone}@s.whatsapp.net`])) || undefined;
      if (!text) {
        this.log.debug(`edição cifrada não aplicada (${secret ? 'não decifrou' : 'original sem messageSecret'}): ${e.targetExternalId}`);
        return;
      }
    }
    if (!text) return;
    // a mesma edição pode chegar nos dois formatos: não reemite
    if (text === m.text && m.editedAt) return;
    const updated = await this.prisma.message.update({ where: { id: m.id }, data: { text, editedAt: new Date() }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(number.tenantId, this.presenter.present(updated));
  }

  /**
   * "Digitando…" do contato. Só repassa ao painel: não cria contato nem conversa (alguém
   * digitando pela primeira vez ainda não é atendimento) e não grava nada.
   */
  async applyPresence(number: WhatsAppNumber, p: InboundPresence) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { tenantId: number.tenantId, numberId: number.id, contact: { phone: p.from } },
      orderBy: { lastMessageAt: 'desc' },
      select: { id: true },
    });
    if (conversation) this.gateway.emitTyping(number.tenantId, { conversationId: conversation.id, state: p.state });
  }

  /**
   * Ligação no número (docs/ligacoes.md). Diz ao painel QUEM liga e PARA QUAL número (aviso na
   * tela) e registra a ligação na conversa, como o WhatsApp: uma linha `type: 'call'` que vai de
   * "recebida" para "atendida no celular" / "perdida" / "recusada". A Evolution não atende.
   *
   * **Fora do ledger** (`UsageService`) de propósito: ligação não é mensagem do WhatsApp, não se
   * cobra. Também não aciona fluxo, boas-vindas nem `lastInboundAt` (não abre a janela de 24h).
   * Sem telefone (o @lid não resolveu) não há contato onde gravar: fica só o aviso.
   */
  async applyCall(number: WhatsAppNumber, c: InboundCall) {
    let contact: { id: string; name: string | null; phone: string } | null = null;
    let conversationId: string | null = null;
    if (c.from) {
      try {
        ({ contact, conversationId } = await this.registrarLigacao(number, c, c.from));
      } catch (err) {
        // o registro é extra: o aviso na tela sai mesmo assim
        this.log.warn(`ligação ${c.callId} não registrada na conversa: ${err instanceof Error ? err.message : err}`);
        contact = await this.prisma.contact.findFirst({ where: { tenantId: number.tenantId, phone: { in: phoneVariants(c.from) } }, select: { id: true, name: true, phone: true } });
      }
    }
    this.gateway.emitCall(number.tenantId, {
      callId: c.callId,
      status: c.status,
      isVideo: c.isVideo,
      at: c.at.toISOString(),
      numberId: number.id,
      numberLabel: number.label,
      numberPhone: number.phone,
      contactName: contact?.name || null,
      phone: contact?.phone ?? c.from ?? null,
      conversationId,
    });
    if (c.status === 'offer') this.log.log(`ligação ${c.isVideo ? 'de vídeo ' : ''}de ${c.from ?? c.jid} para ${number.label} (${number.phone})`);
  }

  /**
   * Linha da ligação na conversa. Contato e conversa nascem se não existirem (quem liga pela
   * primeira vez entra na fila, como quem manda a primeira mensagem). Perdida/recusada conta
   * como mensagem nova: não lida, espera e encerrada volta para a fila. Os eventos da mesma
   * ligação chegam em paralelo (fila com concorrência): o `@@unique([numberId, externalId])`
   * segura a linha única e quem perde a corrida tenta de novo.
   */
  private async registrarLigacao(number: WhatsAppNumber, c: InboundCall, phone: string, tentativa = 0): Promise<{ contact: Contact; conversationId: string }> {
    const contact = (await this.prisma.contact.findFirst({ where: { tenantId: number.tenantId, phone: { in: phoneVariants(phone) } } }))
      ?? (await this.contacts.createContact(number, phone));
    const { modo, freeReported } = contact.isGroup ? { modo: 'free' as const, freeReported: false } : await conversationMode(this.prisma, number.tenantId, contact.phone, number.id);
    const isento = modo !== 'none';
    let conversation = (await channelConversation(this.prisma, number, contact.id, { tenantId: number.tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { numberId: number.id, contactId: contact.id }, orderBy: { lastMessageAt: 'desc' } }))
      ?? (await this.prisma.conversation.create({ data: { tenantId: number.tenantId, numberId: number.id, contactId: contact.id, status: modo === 'free' ? 'in_progress' : 'waiting', ticketExempt: isento, freeReported } }));
    conversation = await this.support.departamentoDoNumero(conversation, number);

    const externalId = callExternalId(c.callId);
    const existente = await this.prisma.message.findFirst({ where: { numberId: number.id, externalId }, select: { id: true, content: true } });
    const antes = (existente?.content as unknown as CallContent | null)?.outcome;
    const outcome = desfechoDaLigacao(antes, c.status);
    if (existente && outcome === antes) return { contact, conversationId: conversation.id };

    const content: CallContent = { kind: 'call', isVideo: c.isVideo, outcome };
    const text = textoDaLigacao(c.isVideo, outcome);
    const gravada = await (existente
      ? this.prisma.message.update({ where: { id: existente.id }, data: { content: content as unknown as Prisma.InputJsonValue, text }, include: MESSAGE_INCLUDE })
      : this.prisma.message.create({
          data: { conversationId: conversation.id, numberId: number.id, direction: 'in', type: 'call', status: 'delivered', text, content: content as unknown as Prisma.InputJsonValue, externalId, createdAt: c.at },
          include: MESSAGE_INCLUDE,
        })
    ).catch((err) => {
      // outro evento da mesma ligação criou a linha agora: refaz com ela já existindo
      if (!existente && tentativa < 2 && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    });
    if (!gravada) return this.registrarLigacao(number, c, phone, tentativa + 1);
    const message = gravada;

    const semResposta = ficouSemResposta(outcome) && !ficouSemResposta(antes ?? 'ringing');
    // conversa livre (grupo ou "Conversa livre" do isento) não reabre atendimento
    if (semResposta && conversation.status === 'closed' && modo !== 'free') conversation = await this.lifecycle.setStatusSystem(conversation.id, 'waiting');
    // a conversa sobe na lista como no WhatsApp; nunca volta o relógio se já houve mensagem depois
    const quando = conversation.lastMessageAt && conversation.lastMessageAt > message.createdAt ? conversation.lastMessageAt : message.createdAt;
    conversation = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: quando,
        ...(quando === message.createdAt && { lastMessagePreview: text, lastMessageDirection: 'in' }),
        ...(semResposta && { unreadCount: { increment: 1 }, awaitingSince: inicioDaEspera(conversation.awaitingSince, message.createdAt), deviceReplyAt: null }),
      },
    });

    this.gateway.emitMessage(number.tenantId, this.presenter.present(message));
    this.gateway.emitConversation(number.tenantId, conversation);
    return { contact, conversationId: conversation.id };
  }

  /**
   * Aviso do grupo (docs/grupos.md#avisos-do-grupo): "Vitória adicionou João", "Maria saiu". Só em
   * grupo liberado para as conversas (o filtro do webhook já descartou o resto) e que já tem
   * conversa — aviso sozinho não cria conversa. Linha `type: 'system'`, como a da ligação:
   * **fora do ledger**, não conta como não lida, não abre espera nem atendimento, não aciona fluxo.
   */
  async applyGroupEvent(number: WhatsAppNumber, e: InboundGroupEvent) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { tenantId: number.tenantId, numberId: number.id, contact: { phone: e.groupJid, isGroup: true } },
      orderBy: { lastMessageAt: 'desc' },
    });
    if (!conversation) return;

    const nomes = await this.nomesNoGrupo(number, conversation.id, [...e.participants, ...(e.author ? [e.author] : [])]);
    const autor = e.author ? nomes.get(e.author.jid) : undefined;
    const alvos = e.participants.map((p) => nomes.get(p.jid) ?? 'um participante');
    // "entrou"/"saiu" quando quem fez é o próprio participante (ou o WhatsApp não disse quem fez)
    const proprio = !!e.author && e.participants.length === 1 && (e.participants[0].jid === e.author.jid || (!!e.author.phone && e.participants[0].phone === e.author.phone));
    const action = acaoDoEvento(e.action, proprio ? alvos[0] : autor, proprio ? [alvos[0]] : alvos);
    const text = textoDoEvento(action, autor, alvos);
    const content = { kind: 'group_event' as const, action, ...(autor && { actor: autor }), targets: alvos };

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id, numberId: number.id, direction: 'in', type: 'system', status: 'delivered', text,
        content: content as unknown as Prisma.InputJsonValue,
        externalId: chaveDoEvento(e.groupJid, e.action, e.participants.map((p) => p.jid), e.at),
        createdAt: e.at,
      },
      include: MESSAGE_INCLUDE,
    }).catch((err) => {
      // o mesmo evento já virou linha (reenvio do webhook ou da fila)
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    });
    if (!message) return;

    // sobe na lista como no WhatsApp, sem contar como não lida
    const quando = conversation.lastMessageAt && conversation.lastMessageAt > message.createdAt ? conversation.lastMessageAt : message.createdAt;
    const atualizada = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: quando, ...(quando === message.createdAt && { lastMessagePreview: text }) },
    });
    this.gateway.emitMessage(number.tenantId, this.presenter.present(message));
    this.gateway.emitConversation(number.tenantId, atualizada);
  }

  /**
   * Nome de cada pessoa do evento, na ordem: o próprio número (o rótulo dele), o contato da
   * empresa, o nome com que ela escreveu no grupo, o que a Evolution conhece, o telefone. Só @lid,
   * sem nada disso: fica de fora (vira "um participante").
   */
  private async nomesNoGrupo(number: WhatsAppNumber, conversationId: string, pessoas: GroupEventPerson[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const fones = [...new Set(pessoas.map((p) => p.phone).filter((f): f is string => !!f))];
    const variantes = fones.flatMap((f) => phoneVariants(f));
    const [contatos, escreveram] = fones.length
      ? await Promise.all([
          this.prisma.contact.findMany({ where: { tenantId: number.tenantId, isGroup: false, phone: { in: variantes }, name: { not: null } }, select: { phone: true, name: true } }),
          this.prisma.message.findMany({ where: { conversationId, senderPhone: { in: variantes }, senderName: { not: null } }, orderBy: { createdAt: 'desc' }, take: 200, select: { senderPhone: true, senderName: true } }),
        ])
      : [[], []];
    const mesmo = (a: string | null | undefined, b: string) => !!a && phoneVariants(b).includes(a);
    for (const p of pessoas) {
      if (out.has(p.jid)) continue;
      const f = p.phone;
      const nome = (f && mesmo(number.phone, f) ? number.label : undefined)
        ?? (f ? contatos.find((c) => mesmo(c.phone, f))?.name?.trim() : undefined)
        ?? (f ? escreveram.find((m) => mesmo(m.senderPhone, f))?.senderName?.trim() : undefined)
        ?? p.name
        ?? telefoneLegivel(f);
      if (nome) out.set(p.jid, nome);
    }
    return out;
  }

  async numberConnectionChanged(number: WhatsAppNumber, c: { status: NumberStatus; qrCode?: string; phone?: string; transient?: boolean; loggedOut?: boolean; statusReason?: number }) {
    // Logo após parear, o WhatsApp reinicia o socket ('connecting'): é sincronização, não queda.
    // Um número já conectado não regride por causa disso.
    if (c.transient && number.status === 'connected') return;
    // Fechamento definitivo (401/402/403/406, connection-events.ts) com o número CONECTADO = o
    // WhatsApp (ou alguém no celular) removeu o aparelho ou restringiu a conta. O
    // "Desconectar" do painel marca `disconnected` antes de chamar o provider, então não cai aqui.
    const removido = c.loggedOut && number.status === 'connected' ? planRemoval(number, new Date()) : null;
    if (removido) this.log.warn(`Número ${number.label} (${number.phone}) removido pelo WhatsApp (${c.statusReason ?? 401}: ${DEFINITIVE_CLOSE[c.statusReason ?? 401] ?? 'fechamento definitivo'}) — queda ${removido.waRemovedCount} em 24h, reconexão em pausa até ${removido.reconnectBlockedUntil.toISOString()}`);
    // o número que escaneou o QR pode não ser o digitado no cadastro: corrige com o real
    const phone = c.phone && c.phone !== number.phone ? c.phone : undefined;
    // Aquecimento desligado (a pedido): número novo não começa mais com teto de envios por dia.
    // O aquecimento POR HORA (number-warmup.ts) começa no primeiro QR. QR de novo no mesmo
    // telefone continua a contagem; recomeça se o WhatsApp derrubou o número ou se é outro
    // telefone (warmupStartOnPair). Reinício de servidor ou oscilação de rede não mexem nele.
    const recomeco = c.status === 'connected' && number.status === 'pending_qr' ? warmupStartOnPair(number, c.phone) : null;
    const warmup: { warmupStartedAt?: Date; sessionStartedAt?: Date; syncStartedAt?: Date } = recomeco ? { sessionStartedAt: recomeco } : {};
    // voltou a conectar: o WhatsApp entrega em lotes o que chegou enquanto estava fora, e demora.
    // O painel avisa "sincronizando" por alguns minutos a partir daqui (NUMBER_SYNC_NOTICE_MS no front)
    if (c.status === 'connected' && number.status !== 'connected') warmup.syncStartedAt = new Date();
    await this.prisma.whatsAppNumber.update({ where: { id: number.id }, data: { status: c.status, ...warmup, ...removido, ...(phone && { phone }) } }).catch(async (err) => {
      // conflito de unique (tenantId, phone): mantém o telefone antigo, só atualiza status
      if (String(err?.code) === 'P2002') await this.prisma.whatsAppNumber.update({ where: { id: number.id }, data: { status: c.status, ...warmup, ...removido } });
      else throw err;
    });
    this.gateway.emitNumber(number.tenantId, { id: number.id, status: c.status, qrCode: c.qrCode });
    // reconectou (QR lido): a fila do número, parada enquanto estava fora, retoma em ordem
    if (c.status === 'connected' && number.status !== 'connected') {
      const n = await resumeNumber(this.prisma, this.outbound, number.id);
      if (n) this.log.log(`Número ${number.label} reconectou: retomando ${n} conversa(s) na fila de envio`);
      // o que chegou enquanto estava fora (ou "surdo") vem no histórico do pareamento: traz para o painel
      if (number.provider === 'evolution') await this.history.agendarRecuperacao(number.id);
    }
  }
}
