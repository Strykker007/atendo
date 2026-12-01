import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import type { ConversationStatus } from '@prisma/client';
import { CloseReasonsService } from '../close-reasons/close-reasons.module';
import { AuditService } from '../audit/audit.module';
import { PLAN_FEATURE_LABEL, isCpfCnpjLength, messagePreview, resolveSendLimits, type SendLimits } from '@atendo/shared';
import type { MessageContent, MessageTemplate, OutboundMessage, TemplateChoice, TemplateValues } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { StorageService } from '../../common/storage/storage.service';
import type { Message } from '@prisma/client';
import { ConversationsGateway } from './conversations.gateway';
import { QUEUE_OUTBOUND, type OutboundJob } from '../whatsapp/queues';
import { enqueueOutbound, promoteNext, removeOutboundJob, requeueSeq } from '../whatsapp/send-queue';
import { canUseNumber, numberFilter } from '../auth/number-scope';
import { buildTemplateSend } from '../whatsapp/templates';
import { departmentWhere } from '../auth/department-scope';
import { BOT_PAUSE_CLEAR } from './bot-pause';
import { InterpolationService } from '../../common/interpolation/interpolation.service';
import { interpolate } from '../flows/answer';
import { spin } from './spin';
import { COLD_UNOFFICIAL_MESSAGE, claimColdContact, coldQuota, coldQuotaMessage, hasColdSlot, isWarm } from './cold-send';
import { RedisService } from '../../common/redis/redis.service';
import { buildCloseMessage, DEFAULT_CLOSE_TEXT } from './close-message';
import { PermissionsService } from '../auth/permissions.service';
import { exemptMode, isTicketExempt } from '../ignored-contacts/ignored-contacts';
import { clip } from '../../common/clip';
import { outboundMediaType } from './sticker';
import { channelConversation, channelIdOf, lastInboundOn, type ChannelFields } from './channel';
import { MESSAGE_INCLUDE, MessagePresenter, type PresentedMessage } from './message-presenter';
import { may, type Viewer } from './conversation-viewer';
import { recordConversationEvent, type ConversationEventInput } from './conversation-events';
import { ConversationNotesService } from './conversation-notes.service';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { LIST_INCLUDE, ehLivre } from './conversation-selects';

/** Consulta "este telefone tem WhatsApp?" no provider do número (null = não sabe). */
export type PhoneCheck = (numberId: string, phone: string) => Promise<boolean | null>;

/**
 * Vagas de contato frio por dia no número QR: o `coldPerDay` que o dono ajustou, senão o padrão.
 * `0` = trava desligada: vaga sem fim, mas a vaga continua sendo registrada (`hasColdSlot` do fluxo).
 */
const coldPerDay = (sendLimits: Prisma.JsonValue | null | undefined) => resolveSendLimits('evolution', sendLimits as Partial<SendLimits> | null).coldPerDay || Number.MAX_SAFE_INTEGER;
export const META_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Valores de um template escolhido (tela ou config salva): variáveis, botões e arquivo do cabeçalho. */
export type TemplateValuesInput = Pick<TemplateChoice, 'header' | 'body' | 'buttons' | 'headerMediaKey' | 'headerMediaName'>;

/**
 * Template pronto para envio. Com cabeçalho de mídia: `mediaKey`/`media` para o `send` do
 * atendente e `systemMedia` para o `sendAsSystem` (lembrete, transmissão).
 */
export type TemplateOutbound = Omit<OutboundMessage, 'to'> & { mediaKey?: string; systemMedia?: { key: string; type: 'image' | 'video' | 'document'; name?: string } };

/** Assinatura do atendente no formato do painel (`*Nome:*` na 1ª linha); já assinada fica como está. */
export function signText(text: string, name: string): string {
  return /^\*[^*\n]{1,80}?:?\*\n/.test(text) ? text : `*${name.slice(0, 80)}:*\n${text.trim()}`;
}

/** O contato escreveu nas últimas 24h? Fora disso a Meta só aceita template. */
export const inMetaWindow = (lastInboundAt: Date | null | undefined) => !!lastInboundAt && Date.now() - lastInboundAt.getTime() < META_WINDOW_MS;

/** WhatsApp limita o encaminhamento a 5 conversas por vez; seguimos a mesma regra. */
export const FORWARD_MAX_TARGETS = 5;

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly gateway: ConversationsGateway,
    private readonly storage: StorageService,
    private readonly interpolation: InterpolationService,
    private readonly redis: RedisService,
    private readonly closeReasons: CloseReasonsService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUE_OUTBOUND) private readonly outbound: Queue<OutboundJob>,
    private readonly permissions: PermissionsService,
    private readonly presenter: MessagePresenter,
    private readonly notes: ConversationNotesService,
    private readonly lifecycle: ConversationLifecycleService,
  ) {}

  // ---------- leitura ----------

  /** Histórico (e auditoria do atendimento) de quem assumiu a conversa de quem. */
  async registrarAssumiu(tenantId: string, conversationId: string, byId: string, fromId: string, fromStatus: ConversationStatus, como: string) {
    const anterior = await this.prisma.user.findUnique({ where: { id: fromId }, select: { name: true } });
    await this.registrar({ tenantId, conversationId, type: 'transferred', actorId: byId, targetId: byId, fromStatus, toStatus: 'in_progress', reason: `Assumiu o atendimento de ${anterior?.name ?? 'outra pessoa'} (${como})` });
  }

  /**
   * Fila de atendimento travada (docs/fila-de-atendimento.md#quem-pode-puxar): com a distribuição
   * automática e "atendente não puxa" ligados, só quem pode transferir qualquer conversa
   * (gerente/admin) tira contato da fila na mão. O atendente recebe pela distribuição.
   */
  async assertQueueAllows(tenantId: string, viewer: Viewer) {
    if (may(viewer, 'conversations.transfer_any')) return;
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { autoDistribute: true, autoDistributeLockClaim: true } });
    if (s?.autoDistribute && s.autoDistributeLockClaim) {
      throw new ForbiddenException('A distribuição é automática: os contatos da fila chegam para você sozinhos, por ordem de chegada e até o limite de atendimentos.');
    }
  }

  /**
   * Aviso ao cliente de que o atendimento foi encerrado (Configurações → Encerramento). Sai com a
   * conversa já encerrada e sem reabrir (`allowClosed`), pela fila de saída (quota, janela de 24h
   * da Meta, ledger). O "ok/obrigado" que vem em resposta cai na carência e não reabre (reopen.ts).
   * Nunca derruba o encerramento: desconectado, fora da janela ou descadastrado só pulam o aviso.
   */
  async sendCloseNotice(tenantId: string, conversationId: string, fallbackAgentId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { closeMessageEnabled: true, closeMessageText: true } });
    if (!s?.closeMessageEnabled) return;
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId, status: 'closed' }, select: { closedAt: true, assigneeId: true } });
    if (!conv?.closedAt) return;
    // {{atendente}}: o dono do atendimento; sem dono, quem encerrou
    const agent = await this.prisma.user.findFirst({ where: { id: conv.assigneeId ?? fallbackAgentId, tenantId }, select: { name: true } });
    const text = buildCloseMessage(s.closeMessageText ?? DEFAULT_CLOSE_TEXT, agent?.name);
    if (!text) return;
    // um aviso por encerramento: repetir a chamada (duplo clique, retry) não manda duas vezes
    await this.sendAsSystem(conversationId, text, undefined, undefined, { allowClosed: true, idempotencyKey: `close-${conversationId}-${conv.closedAt.getTime()}` })
      .catch((err) => this.log.warn(`aviso de encerramento não enviado (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  /** Departamento padrão do número, se ainda ativo (docs/departamentos.md#departamento-do-número). */
  async departamentoPadrao(tenantId: string, id: string | null) {
    if (!id) return null;
    return (await this.prisma.department.count({ where: { id, tenantId, isActive: true } })) ? id : null;
  }

  /**
   * Status de uma conversa NOVA aberta pelo painel conforme a lista de isentos: conversa livre já
   * nasce aberta e sem dono (docs/contatos-isentos.md#conversa-livre); o resto nasce em Aguardando.
   */
  async novaConversaPorModo(tenantId: string, phone: string) {
    const modo = await exemptMode(this.prisma, tenantId, phone);
    return modo === 'free'
      ? { status: 'in_progress' as const, assigneeId: null, ticketExempt: true }
      : { status: 'waiting' as const, ticketExempt: modo !== 'none' };
  }

  async one(tenantId: string, id: string) {
    const row = await this.prisma.conversation.findFirstOrThrow({
      where: { id, tenantId },
      include: LIST_INCLUDE,
    });
    return this.presenter.presentContact(await this.presentChannel(row));
  }

  /**
   * Conversa aberta na tela: `number`/`numberId`/`lastInboundAt` são os do número de ENVIO
   * (docs/troca-de-numero.md) — é com eles que o composer decide janela, template e o
   * `expectedNumberId`. `homeNumber` = o número em que a conversa nasceu. Nunca trocou: igual.
   */
  private async presentChannel<T extends ChannelFields & { tenantId: string; number: { id: string } }>(row: T) {
    const base = { ...row, homeNumber: row.number };
    if (!row.channelChangedAt) return base;
    const lastInboundAt = await lastInboundOn(this.prisma, row, channelIdOf(row));
    if (!row.channelNumberId) return { ...base, lastInboundAt };
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: row.channelNumberId, tenantId: row.tenantId }, select: LIST_INCLUDE.number.select });
    return number ? { ...base, number: number as T['number'], numberId: number.id, lastInboundAt } : { ...base, lastInboundAt };
  }

  /**
   * A conversa vista pelo número de envio: `numberId`, `number` (linha inteira) e `lastInboundAt`
   * (janela de 24h) passam a ser os do canal — ou os de `via`, quando o envio tem número próprio
   * (transmissão, lembrete pelo número do sistema). Conversa que nunca trocou de número e envio
   * pelo número dela voltam como vieram: regra antiga intacta (docs/troca-de-numero.md).
   */
  async comCanal<T extends ChannelFields & { tenantId: string; number: unknown }>(conv: T, via?: string | null): Promise<T> {
    const alvo = via ?? channelIdOf(conv);
    if (!conv.channelChangedAt && alvo === conv.numberId) return conv;
    const lastInboundAt = await lastInboundOn(this.prisma, conv, alvo);
    const number = alvo === conv.numberId && conv.number && typeof conv.number === 'object' && 'tenantId' in conv.number
      ? conv.number
      : await this.prisma.whatsAppNumber.findFirst({ where: { id: alvo, tenantId: conv.tenantId } });
    if (!number) throw new UnprocessableEntityException('O número de envio desta conversa não existe mais. Escolha outro em "Enviando por".');
    return { ...conv, numberId: alvo, number: number as T['number'], lastInboundAt };
  }

  /**
   * Atendente troca o número de envio (docs/troca-de-numero.md). Só API oficial → API oficial,
   * conversa aberta e de quem troca (ou livre/isenta, ou quem pode assumir a dos outros). Não
   * manda nada: com a janela do número novo fechada, o composer pede o template.
   */
  async switchChannel(tenantId: string, by: Viewer, id: string, numberId: string) {
    if (!may(by, 'conversations.switch_number')) throw new ForbiddenException('Você não tem permissão para trocar o número de envio.');
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { number: true, contact: { select: { isGroup: true } } } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Abra um novo atendimento para trocar o número.');
    if (conv.contact.isGroup) throw new BadRequestException('Grupo não troca de número.');
    if (conv.assigneeId && conv.assigneeId !== by.id && !conv.ticketExempt && !may(by, 'conversations.take_over')) {
      throw new ForbiddenException('Só quem está atendendo pode trocar o número de envio.');
    }
    if (!conv.assigneeId && !conv.ticketExempt) throw new BadRequestException('Assuma o atendimento antes de trocar o número de envio.');
    const atual = await this.comCanal(conv);
    if (atual.number.provider !== 'meta') throw new BadRequestException('Trocar o número de envio só existe na API oficial.');
    if (atual.numberId === numberId) return this.one(tenantId, id);
    const destino = await this.prisma.whatsAppNumber.findFirst({ where: { id: numberId, tenantId, deletedAt: null } });
    if (!destino || !canUseNumber(by, destino.id)) throw new NotFoundException('Número não encontrado');
    if (destino.provider !== 'meta') throw new BadRequestException('O número novo precisa ser da API oficial.');
    if (!destino.isActive || destino.status !== 'connected') throw new BadRequestException(`O número "${destino.label}" está desconectado.`);
    // o contato já tem atendimento ABERTO no número novo (conversa própria ou outra que envia por ele):
    // juntar dois atendimentos abertos não é troca de número — abra aquela
    const aberta = await this.prisma.conversation.findFirst({
      where: { tenantId, contactId: conv.contactId, id: { not: conv.id }, status: { not: 'closed' }, OR: [{ numberId: destino.id }, { channelNumberId: destino.id }] },
      select: { id: true },
    });
    if (aberta) throw new ConflictException({ code: 'channel_busy', conversationId: aberta.id, message: `Este contato já tem um atendimento aberto pelo número "${destino.label}". Abra aquela conversa.` });
    await this.aplicarCanal(conv.id, destino.id, by.id);
    return this.one(tenantId, id);
  }

  /**
   * Mensagem do contato numa conversa que já trocou de número: entrou pelo número de envio →
   * atualiza a janela dele; entrou por outro (o antigo, por exemplo) → a conversa passa a
   * responder por ele, que é onde a janela está aberta. Mensagem fora de ordem (mais antiga que a
   * última recebida) não muda o canal. Nunca derruba a entrada da mensagem.
   */
  async followInboundChannel(antes: ChannelFields & { channelHistory: string[] }, numberId: string, at: Date) {
    if (!antes.channelChangedAt) return;
    try {
      if (channelIdOf(antes) === numberId) {
        await this.prisma.conversation.updateMany({ where: { id: antes.id, OR: [{ channelLastInboundAt: null }, { channelLastInboundAt: { lt: at } }] }, data: { channelLastInboundAt: at } });
        return;
      }
      if (antes.lastInboundAt && at < antes.lastInboundAt) return;
      await this.aplicarCanal(antes.id, numberId, null, 'o contato escreveu por este número');
    } catch (err) {
      this.log.error(`canal da conversa ${antes.id} não acompanhou a mensagem do número ${numberId}: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Grava a troca do número de envio — sem conferir permissão nem posse (quem chama confere).
   * `alvo` = o número da conversa: volta ao normal (`channelNumberId` nulo). Leva a janela de 24h
   * do número novo, o histórico de canais e o evento `channel_changed`. Devolve false se já era ele.
   */
  async aplicarCanal(conversationId: string, alvo: string, actorId: string | null, motivo?: string) {
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { number: { select: { label: true } }, channelNumber: { select: { label: true } } } });
    const atual = channelIdOf(conv);
    if (atual === alvo) return false;
    const destino = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: alvo, tenantId: conv.tenantId }, select: { label: true } });
    const janela = await lastInboundOn(this.prisma, conv, alvo);
    const home = alvo === conv.numberId;
    // o número era canal de outra conversa ENCERRADA do contato: a partir daqui ele é desta
    if (!home) await this.prisma.conversation.updateMany({ where: { contactId: conv.contactId, channelNumberId: alvo, id: { not: conv.id }, status: 'closed' }, data: { channelNumberId: null } });
    let r: Prisma.BatchPayload;
    try {
      r = await this.prisma.conversation.updateMany({
        // otimista: se outra troca passou no meio, esta não sobrescreve
        where: { id: conv.id, channelNumberId: conv.channelNumberId },
        data: {
          channelNumberId: home ? null : alvo,
          channelChangedAt: new Date(),
          channelLastInboundAt: janela,
          ...(!home && !conv.channelHistory.includes(alvo) && { channelHistory: { set: [...conv.channelHistory, alvo] } }),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Este número já está em uso por outra conversa deste contato.');
      throw err;
    }
    if (r.count === 0) throw new ConflictException('O número de envio desta conversa mudou agora há pouco. Abra a conversa de novo.');
    const de = (conv.channelNumber ?? conv.number).label;
    await this.registrar({ tenantId: conv.tenantId, conversationId: conv.id, type: 'channel_changed', actorId, fromStatus: conv.status, toStatus: conv.status, reason: `${de} → ${destino.label}${motivo ? ` (${motivo})` : ''}` });
    this.gateway.emitConversation(conv.tenantId, await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } }));
    return true;
  }

  /** Número de envio da conversa (linha inteira) — template no composer é conferido nele. */
  async channelNumberOf(tenantId: string, id: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { number: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    return (await this.comCanal(conv)).number;
  }

  /**
   * Checagem antes do 1º envio a um contato neste número (docs/envio.md#número-sem-whatsapp):
   * mandar para telefone inexistente é sinal de lista comprada. `false` marca o contato e recusa;
   * `null` (provider não sabe) deixa seguir. Quem chama passa a consulta (o provider fica no
   * módulo do WhatsApp, que depende deste).
   */
  async assertHasWhatsApp(contactId: string, numberId: string, phone: string, check?: PhoneCheck) {
    if (!check) return;
    const anterior = await this.prisma.conversation.findFirst({ where: { contactId, numberId, lastInboundAt: { not: null } }, select: { id: true } });
    if (anterior) return; // já escreveu por este número: existe
    if ((await check(numberId, phone)) === false) {
      await this.prisma.contact.update({ where: { id: contactId }, data: { waInvalidAt: new Date() } });
      throw new BadRequestException({ code: 'contact_no_whatsapp', message: `O número ${phone} não tem WhatsApp.` });
    }
  }

  /** Última mensagem do contato NESTE número, somando as conversas dele aqui — base do envio frio. */
  private async lastInboundOnNumber(c: { contactId: string; numberId: string; lastInboundAt: Date | null }) {
    if (isWarm(c.lastInboundAt)) return c.lastInboundAt;
    const r = await this.prisma.conversation.aggregate({ where: { contactId: c.contactId, numberId: c.numberId }, _max: { lastInboundAt: true } });
    return r._max.lastInboundAt;
  }

  /**
   * Regra do envio frio (cold-send.ts): o contato não escreveu neste número nas últimas 24h.
   * QR → o atendente gasta uma das vagas de contato frio do dia (409
   * `cold_quota_exhausted` quando acabam); o automático é recusado (409 `cold_send_unofficial`).
   * Oficial → a Meta já exige template (checado antes); para o atendente entra também o recurso
   * do plano. Envio do sistema não confere o recurso: campanha e agenda têm os próprios.
   */
  async assertColdAllowed(c: { tenantId: string; contactId: string; numberId: string; lastInboundAt: Date | null; number: { provider: string; sendLimits?: Prisma.JsonValue | null } }, author?: Viewer) {
    if (isWarm(await this.lastInboundOnNumber(c))) return;
    // grupo nas conversas: o admin liberou o grupo, não é "contato frio" (docs/grupos.md#grupos-nas-conversas)
    if ((await this.prisma.contact.findUnique({ where: { id: c.contactId }, select: { isGroup: true } }))?.isGroup) return;
    if (c.number.provider !== 'meta') {
      if (!author) {
        // automático: só segue se um atendente já gastou a vaga deste contato (falou primeiro ou disparou o fluxo)
        if (await hasColdSlot(this.redis, c.numberId, c.contactId)) return;
        throw new ConflictException({ code: 'cold_send_unofficial', message: COLD_UNOFFICIAL_MESSAGE });
      }
      const vaga = await claimColdContact(this.redis, c.numberId, c.contactId, coldPerDay(c.number.sendLimits));
      if (!vaga.ok) throw new ConflictException({ code: 'cold_quota_exhausted', message: coldQuotaMessage(vaga.resetsAt, vaga.max), resetsAt: vaga.resetsAt });
      return;
    }
    if (!author || author.role === 'super_admin') return;
    const plan = await this.usage.limits(c.tenantId);
    if (!plan?.limits.features?.includes('proactive_messaging')) {
      throw new ForbiddenException({ code: 'feature_proactive', message: `"${PLAN_FEATURE_LABEL.proactive_messaging}" não está incluído no seu plano: falar com quem não escreveu nas últimas 24h depende dele. Faça upgrade em Plano e uso.` });
    }
  }

  /**
   * Antes de um fluxo disparado À MÃO começar: o que faria ele falhar em silêncio no 1º envio vira
   * erro na hora, para o atendente. Contato frio no QR gasta uma vaga do dia (como se o atendente
   * tivesse escrito) — depois disso as mensagens do fluxo passam (`hasColdSlot`).
   */
  async assertFlowCanStart(conversationId: string) {
    const achada = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { number: { select: { provider: true, status: true, sendLimits: true } }, contact: { select: { optOutAt: true } } } });
    if (!achada) throw new NotFoundException('Conversa não encontrada');
    // o fluxo sai pelo número de envio (docs/troca-de-numero.md)
    const conv = await this.comCanal(achada);
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para iniciar um fluxo.');
    if (conv.number.status !== 'connected') throw new BadRequestException('O número está desconectado: o fluxo não teria como enviar. Conecte de novo em Números.');
    if (conv.contact.optOutAt) throw new BadRequestException('O contato pediu para não receber mensagens automáticas, então o fluxo não pode ser enviado. Responda pelo campo de mensagem.');
    if (isWarm(await this.lastInboundOnNumber(conv))) return;
    if (conv.number.provider === 'meta') throw new BadRequestException('O contato não escreve há mais de 24 horas: na API oficial, depois disso só sai template aprovado. Use "Enviar template".');
    const vaga = await claimColdContact(this.redis, conv.numberId, conv.contactId, coldPerDay(conv.number.sendLimits));
    if (!vaga.ok) throw new ConflictException({ code: 'cold_quota_exhausted', message: coldQuotaMessage(vaga.resetsAt, vaga.max), resetsAt: vaga.resetsAt });
  }

  /** Vagas de contato frio usadas no número (só QR; o oficial fala primeiro por template). */
  async coldQuota(tenantId: string, numberId: string) {
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: numberId, tenantId, deletedAt: null }, select: { provider: true, sendLimits: true } });
    if (!number) throw new NotFoundException('Número não encontrado');
    if (number.provider === 'meta') return null;
    return coldQuota(this.redis, numberId, coldPerDay(number.sendLimits));
  }

  /**
   * Envio pelo sistema (fluxos de automação): sem autor humano, não assume a conversa,
   * respeita quota e janela de 24h, passa pela mesma fila.
   */
  async sendAsSystem(conversationId: string, text?: string, media?: { key: string; type: 'image' | 'document' | 'audio' | 'video'; name?: string; voice?: boolean }, interactive?: import('@atendo/shared').InteractiveMenu, opts?: {
    idempotencyKey?: string;
    /** piso desde a entrega da anterior (atraso do Conteúdo) */
    minGapMs?: number;
    /** template aprovado (Meta): dispensa a janela de 24h, conta na quota de templates */
    template?: NonNullable<OutboundMessage['template']>;
    /** envia em conversa encerrada sem reabrir (lembrete): ela continua encerrada até o contato responder */
    allowClosed?: boolean;
    /** dispensa a regra do envio frio — só a Agenda (lembretes e aviso ao profissional), ver cold-send.ts */
    allowCold?: boolean;
    /** sai por este número, não pelo de envio da conversa (transmissão, número do sistema) — docs/troca-de-numero.md */
    numberId?: string;
  }) {
    const key = opts?.idempotencyKey;
    if (key) {
      // mesmo envio repetido (job reprocessado, lote de campanha refeito): devolve o que já existe
      const dup = await this.byIdempotencyKey(conversationId, key);
      if (dup) return dup;
    }
    const achada = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { number: true, contact: { select: { optOutAt: true, waInvalidAt: true } } } });
    if (!achada || (achada.status === 'closed' && !opts?.allowClosed)) throw new BadRequestException('Conversa indisponível');
    // número, janela e cota daqui para baixo são os do número por onde a mensagem sai
    const conv = await this.comCanal(achada, opts?.numberId);
    // descadastro vale para TODO envio automático (docs/envio.md#descadastro); o atendente segue respondendo
    if (conv.contact.optOutAt) throw new BadRequestException({ code: 'contact_opted_out', message: 'O contato pediu para não receber mensagens automáticas.' });
    if (conv.contact.waInvalidAt) throw new BadRequestException({ code: 'contact_no_whatsapp', message: 'Este telefone não tem WhatsApp.' });
    if (conv.number.status !== 'connected') throw new BadRequestException('O número está desconectado: a mensagem automática não saiu. Conecte de novo em Números (QR Code).');
    const template = opts?.template;
    if (template && conv.number.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');
    if (conv.number.provider === 'meta' && !template && !inMetaWindow(conv.lastInboundAt)) throw new BadRequestException('O contato não escreve há mais de 24 horas: na API oficial da Meta, depois disso só sai template aprovado.');
    if (!opts?.allowCold) await this.assertColdAllowed(conv);
    const quota = await this.usage.canSend(conv.tenantId, template ? 'templates' : 'messages', conv.numberId);
    if (!quota.ok) throw new ForbiddenException(quota.reason);
    // variações `{Oi|Olá}` sorteadas por envio: robô mandando o texto idêntico a todos é padrão de spam
    if (text) text = spin(text);
    // no histórico do painel a mensagem interativa aparece como texto + opções numeradas
    const shown = interactive?.options.length ? `${text ?? ''}\n\n${interactive.options.map((o, i) => `${i + 1} - ${o.title}`).join('\n')}` : text;
    const created = await this.createOnce(conversationId, key, () => this.prisma.message.create({
      data: { conversationId, numberId: conv.numberId, direction: 'out', type: template ? 'template' : media ? media.type : 'text', status: 'pending', text: shown, mediaUrl: media?.key, mediaName: media?.name, idempotencyKey: key, raw: template ? ({ template } as Prisma.InputJsonValue) : interactive ? ({ interactive, body: text } as unknown as Prisma.InputJsonValue) : media?.voice === false ? { voice: false } : undefined },
    }));
    if (!created.fresh) return created.message;
    const message = created.message;
    await this.prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date(), lastMessagePreview: clip(messagePreview({ type: template ? 'template' : media ? media.type : 'text', text: shown, mediaName: media?.name }), 120), awaitingSince: null } });
    await enqueueOutbound(this.outbound, message, { minGapMs: opts?.minGapMs });
    this.gateway.emitMessage(conv.tenantId, this.presenter.present(message));
    return message;
  }

  /** Número do tenant usado para mensagens do sistema (lembretes): o preferido nas configurações ou o primeiro conectado. */
  private async systemNumber(tenantId: string, preferredId?: string | null) {
    const n = (preferredId && (await this.prisma.whatsAppNumber.findFirst({ where: { id: preferredId, tenantId, status: 'connected', isActive: true } })))
      || (await this.prisma.whatsAppNumber.findFirst({ where: { tenantId, status: 'connected', isActive: true }, orderBy: { createdAt: 'asc' } }));
    if (!n) throw new BadRequestException('Nenhum número conectado para enviar. Conecte um número em Números.');
    return n;
  }

  /**
   * Manda uma mensagem do sistema para um contato: reaproveita a conversa aberta ou cria uma.
   *
   * `allowClosed` (lembretes): sem conversa aberta, usa a última do contato no número do sistema
   * — ou cria — e envia nela **sem reabrir**. Sem isto a conversa nascia encerrada e o
   * `sendAsSystem` recusava: lembrete para quem não estava em atendimento nunca saía.
   *
   * `outsideWindow`: número Meta e contato fora da janela de 24h → pede o template a quem chamou
   * (recebe o número, porque o template é aprovado por conta). Sem ele, o envio é recusado.
   */
  async sendToContact(tenantId: string, contactId: string, text: string, opts?: { preferredNumberId?: string | null; interactive?: import('@atendo/shared').InteractiveMenu; idempotencyKey?: string; allowClosed?: boolean; allowCold?: boolean; checkPhone?: PhoneCheck; outsideWindow?: (numberId: string) => Promise<TemplateOutbound | null> }) {
    const contact = await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    let conv = await this.prisma.conversation.findFirst({ where: { tenantId, contactId, status: { not: 'closed' } }, orderBy: { lastMessageAt: 'desc' }, include: { number: { select: { provider: true } } } });
    // sem conversa aberta: sai pelo número do sistema (não pelo canal de uma conversa encerrada)
    let via: string | undefined;
    if (!conv) {
      const number = await this.systemNumber(tenantId, opts?.preferredNumberId);
      via = number.id;
      const doNumero = opts?.allowClosed
        ? (await channelConversation(this.prisma, number, contactId, { tenantId })) ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }))
        : null;
      conv = (doNumero && (await this.prisma.conversation.findUnique({ where: { id: doNumero.id }, include: { number: { select: { provider: true } } } })))
        || (await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, status: 'closed', closedAt: new Date(), ticketExempt: await isTicketExempt(this.prisma, tenantId, contact.phone) }, include: { number: { select: { provider: true } } } }));
    }
    // aberta: pelo número de envio dela (docs/troca-de-numero.md)
    const canal = await this.comCanal(conv, via);
    await this.assertHasWhatsApp(contact.id, canal.numberId, contact.phone, opts?.checkPhone);
    const send = { idempotencyKey: opts?.idempotencyKey, allowClosed: opts?.allowClosed, allowCold: opts?.allowCold, numberId: via };
    if (canal.number.provider === 'meta' && !inMetaWindow(canal.lastInboundAt) && opts?.outsideWindow) {
      const tpl = await opts.outsideWindow(canal.numberId);
      if (!tpl?.template) throw new BadRequestException('O contato não escreve há mais de 24 horas e não há template aprovado configurado para este envio (na API oficial, depois de 24 horas só sai template).');
      return this.sendAsSystem(conv.id, tpl.text, tpl.systemMedia, undefined, { ...send, template: tpl.template });
    }
    return this.sendAsSystem(conv.id, text, undefined, opts?.interactive, send);
  }

  /**
   * Envio de TRANSMISSÃO: sempre pelo número da campanha (na conversa do contato com ele, sem
   * reabrir — fica encerrada até o contato responder), com a mídia e o template da campanha.
   * Contato frio liberado: a campanha já passou pelo aceite de risco (QR) ou é template (Meta),
   * e o ritmo/teto ficam no despachante (docs/envio.md#transmissão). Descadastro e "sem
   * WhatsApp" continuam valendo (`sendAsSystem`).
   */
  async sendCampaign(tenantId: string, contactId: string, numberId: string, p: { text?: string; media?: { key: string; type: 'image' | 'document' | 'audio' | 'video'; name?: string }; template?: NonNullable<OutboundMessage['template']>; idempotencyKey: string }) {
    const contact = await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    // a conversa que usa o número da campanha como canal é a do contato (docs/troca-de-numero.md)
    const number = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: numberId, tenantId }, select: { id: true, provider: true } });
    const conv = (await channelConversation(this.prisma, number, contactId, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId, numberId }, orderBy: { lastMessageAt: 'desc' } }))
      ?? (await this.prisma.conversation.create({ data: { tenantId, numberId, contactId, status: 'closed', closedAt: new Date() } }));
    await this.assertHasWhatsApp(contact.id, numberId, contact.phone);
    return this.sendAsSystem(conv.id, p.text, p.media, undefined, { idempotencyKey: p.idempotencyKey, template: p.template, allowClosed: true, allowCold: true, numberId });
  }

  /** Manda para um telefone qualquer (ex.: WhatsApp do barbeiro). Cria contato/conversa se preciso. */
  async sendToPhone(tenantId: string, phone: string, text: string, opts?: { closeAfter?: boolean; contactName?: string; preferredNumberId?: string | null; idempotencyKey?: string; allowCold?: boolean; checkPhone?: PhoneCheck }) {
    const clean = phone.replace(/\D/g, '');
    const contact = await this.prisma.contact.upsert({ where: { tenantId_phone: { tenantId, phone: clean } }, create: { tenantId, phone: clean, name: opts?.contactName, ...(opts?.contactName && { nameSource: 'manual' as const }) }, update: {} });
    const number = await this.systemNumber(tenantId, opts?.preferredNumberId);
    await this.assertHasWhatsApp(contact.id, number.id, clean, opts?.checkPhone);
    let conv = (await channelConversation(this.prisma, number, contact.id, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { contactId: contact.id, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }));
    if (!conv) conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, status: 'closed', closedAt: new Date(), ticketExempt: await isTicketExempt(this.prisma, tenantId, contact.phone) } });
    // conversa fechada: sendAsSystem exige aberta → abre, envia, fecha de novo (não polui a fila)
    if (conv.status === 'closed') await this.prisma.conversation.update({ where: { id: conv.id }, data: { status: 'in_progress' } });
    const m = await this.sendAsSystem(conv.id, text, undefined, undefined, { idempotencyKey: opts?.idempotencyKey, allowCold: opts?.allowCold, numberId: number.id });
    if (opts?.closeAfter !== false) {
      const fechada = await this.prisma.conversation.update({ where: { id: conv.id }, data: { status: 'closed', closedAt: new Date(), ...BOT_PAUSE_CLEAR } });
      // o envio acima emitiu a conversa aberta; sem este aviso ela ficava em "Em atendimento" até o F5
      this.gateway.emitConversation(fechada.tenantId, fechada);
    }
    return m;
  }

  /**
   * Envio do atendente. Sai SEMPRE pelo número da conversa, lido do banco — nada no payload escolhe
   * o número, e não há fallback para outro: se o canal não pode enviar, a mensagem não sai.
   * `expectedNumberId` é o canal que a tela mostrava; se a conversa não está mais nele, 409 sem enviar.
   */
  async send(tenantId: string, author: Viewer, conversationId: string, input: Omit<OutboundMessage, 'to'> & { mediaKey?: string; forwarded?: boolean; expectedNumberId?: string; idempotencyKey?: string; simulateTypingChars?: number; /** cartão no nosso chat (ex.: Pix com "Copiar chave Pix") */ content?: MessageContent }) {
    const authorId = author.id;
    const achada = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      include: { number: true },
    });
    if (!achada) throw new NotFoundException('Conversa não encontrada');
    // daqui para baixo `numberId`/`number`/`lastInboundAt` são os do número de ENVIO
    // (docs/troca-de-numero.md) — conversa que nunca trocou volta igual
    const conv = await this.comCanal(achada);
    // clique duplo / reenvio do front com a mesma chave: devolve a mensagem que já foi criada,
    // antes de qualquer regra (a primeira já passou por todas)
    const key = input.idempotencyKey;
    if (key) {
      const dup = await this.byIdempotencyKey(conv.id, key);
      if (dup) return this.presenter.present(dup);
    }
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para responder.');
    // número de outro tenant nunca deveria acontecer, mas se acontecer é bloqueio, não envio
    if (!conv.number || conv.number.tenantId !== tenantId || !conv.number.isActive) {
      throw new UnprocessableEntityException('Esta conversa não tem um número de WhatsApp válido para responder.');
    }
    if (input.expectedNumberId && input.expectedNumberId !== conv.numberId) {
      throw new ConflictException({ code: 'number_changed', message: `O canal desta conversa mudou para "${conv.number.label}". Confira antes de enviar de novo.` });
    }
    if (conv.number.status !== 'connected') {
      throw new UnprocessableEntityException(`O número "${conv.number.label}" está desconectado. Conecte-o em Números para responder.`);
    }

    // Regra da Meta: fora da janela de 24h só sai template aprovado
    if (conv.number.provider === 'meta' && !input.template) {
      const inWindow = conv.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < META_WINDOW_MS;
      if (!inWindow) throw new BadRequestException('Janela de 24h da Meta expirou. Envie um template aprovado.');
    }
    await this.assertColdAllowed(conv, author);

    const quota = await this.usage.canSend(tenantId, input.template ? 'templates' : 'messages', conv.numberId);
    if (!quota.ok) throw new ForbiddenException(quota.reason);

    // Responder = assumir. Atômico: se outra atendente assumiu no meio tempo, falha com o nome dela.
    // Conversa de OUTRA pessoa: sem permissão, ninguém responde ao cliente por ela — usa nota interna
    // (cadeado) ou transfere para si. Com `conversations.take_over` (padrão do Administrador),
    // responder assume: o atendimento passa para quem escreveu, com registro no histórico
    // (docs/18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa).
    // Conversa livre (grupo, docs/grupos.md) não tem dono: responder não assume. Contato isento
    // assume como qualquer atendimento, mas o dono NÃO trava: quem responde passa a ser o dono
    // (equipe/diretoria esquecida "em atendimento" com alguém não pode ficar sem resposta —
    // docs/contatos-isentos.md#dono-não-trava).
    if (conv.assigneeId !== authorId && !ehLivre(conv)) {
      // fila com distribuição automática: atendente não pega da fila respondendo
      if (!conv.assigneeId && !conv.ticketExempt) await this.assertQueueAllows(tenantId, author);
      const anterior = conv.assigneeId;
      const assume = !!anterior && !conv.ticketExempt && may(author, 'conversations.take_over');
      const livreParaMim = { OR: [{ assigneeId: null }, { assigneeId: authorId }] };
      // assumindo: só troca se ainda está com quem estava (outra pessoa pode ter assumido no meio)
      const onde = conv.ticketExempt ? {} : assume ? { OR: [...livreParaMim.OR, { assigneeId: anterior }] } : livreParaMim;
      const r = await this.prisma.conversation.updateMany({ where: { id: conv.id, ...onde }, data: { assigneeId: authorId, status: 'in_progress' } });
      if (r.count > 0 && conv.ticketExempt && anterior) {
        await this.registrar({ tenantId, conversationId: conv.id, type: 'transferred', actorId: authorId, targetId: authorId, fromStatus: conv.status, toStatus: 'in_progress', reason: 'Respondeu contato isento que estava com outra pessoa' });
      }
      if (r.count > 0 && assume) await this.registrarAssumiu(tenantId, conv.id, authorId, anterior!, conv.status, 'respondendo');
      if (r.count === 0) {
        const owner = await this.prisma.conversation.findUnique({ where: { id: conv.id }, include: { assignee: { select: { name: true } } } });
        throw new ConflictException(`${owner?.assignee?.name ?? 'Outro atendente'} está atendendo. Use uma nota interna ou transfira para você.`);
      }
    }

    const quoted = input.quotedExternalId
      ? await this.prisma.message.findFirst({ where: { numberId: conv.numberId, externalId: input.quotedExternalId, conversation: { tenantId } }, select: { id: true } })
      : null;
    // {{saudacao}}, {{contact.first_name}}… de resposta rápida / mensagem agendada / digitada.
    // Chave desconhecida fica como foi escrita; encaminhada e template saem intactos.
    if (input.text?.includes('{{') && !input.template && !input.forwarded) {
      const agent = await this.prisma.user.findUnique({ where: { id: authorId }, select: { name: true } });
      const ctx = await this.interpolation.forContact(tenantId, conv.contactId, {}, { agentName: agent?.name });
      input = { ...input, text: interpolate(input.text, ctx, undefined, { keepUnknown: true }) };
    }
    // assinatura obrigatória (Configurações → Atendimento): a tela já trava o botão ligado; aqui
    // é para nenhum caminho (app antigo, API) sair sem o nome. Template, encaminhada e Pix saem intactos
    if (input.text?.trim() && !input.template && !input.forwarded && !input.pix && (await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { requireSignature: true } }))?.requireSignature) {
      const nome = (await this.prisma.user.findUnique({ where: { id: authorId }, select: { name: true } }))?.name?.trim();
      if (nome) input = { ...input, text: signText(input.text, nome) };
    }
    // .webp sem legenda sai como figurinha, não como foto (sticker.ts)
    if (!input.template) input = { ...input, type: outboundMediaType(input.type, input.media?.mimeType, input.text) as OutboundMessage['type'] };
    // figurinha não leva texto: o WhatsApp não mostraria, e o histórico não pode mostrar o que não saiu
    if (input.type === 'sticker') input = { ...input, text: undefined, media: input.media && { ...input.media, caption: undefined } };
    const created = await this.createOnce(conv.id, key, () => this.prisma.message.create({
      data: {
        idempotencyKey: key,
        conversationId: conv.id,
        numberId: conv.numberId,
        direction: 'out',
        type: input.template ? 'template' : input.type,
        status: 'pending',
        text: input.text,
        mediaUrl: input.mediaKey ?? input.media?.url,
        mediaMime: input.media?.mimeType,
        mediaName: input.media?.fileName,
        quotedId: input.quotedExternalId,
        quotedMessageId: quoted?.id,
        // só no nosso histórico: nem a Cloud API nem a Evolution aceitam marcar o envio como
        // encaminhado, então no celular do contato chega como mensagem comum
        forwarded: input.forwarded ?? false,
        authorId,
        // `simulateTypingChars`: envio do atendente que ninguém digitou (resposta rápida, encaminhada,
        // agendada, só mídia) — o envio mostra "digitando…" por esse tamanho (docs/envio.md#humanização)
        raw: input.template || input.pix || input.simulateTypingChars !== undefined
          ? ({ ...(input.template && { template: input.template }), ...(input.pix && { pix: input.pix }), ...(input.simulateTypingChars !== undefined && { simulateTypingChars: input.simulateTypingChars }) } as Prisma.InputJsonValue)
          : undefined,
        content: input.content ? (input.content as unknown as Prisma.InputJsonValue) : undefined,
      },
      include: MESSAGE_INCLUDE,
    }));
    if (!created.fresh) return this.presenter.present(created.message);
    const message = created.message;

    const updatedConv = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        status: conv.status === 'waiting' ? 'in_progress' : conv.status,
        lastMessageAt: new Date(),
        lastMessagePreview: clip(messagePreview({ type: input.template ? 'template' : input.type, text: input.text, mediaName: input.media?.fileName }), 120),
        awaitingSince: null,
        unreadCount: 0,
      },
    });

    await enqueueOutbound(this.outbound, message);
    this.gateway.emitMessage(tenantId, this.presenter.present(message));
    this.gateway.emitConversation(tenantId, updatedConv);
    return this.presenter.present(message);
  }

  /**
   * Template + valores digitados/configurados → mensagem pronta para `send`/`sendAsSystem`.
   * Os valores aceitam `{{contact.first_name}}`, globais e `vars` (ex.: `{{servico}}` do
   * lembrete); variável que resolve vazia conta como não preenchida (400 com o nome dela).
   */
  async templateMessage(tenantId: string, contactId: string, definition: MessageTemplate, values: TemplateValuesInput, extra?: { agentName?: string | null; vars?: Record<string, string> }): Promise<TemplateOutbound> {
    // o arquivo do cabeçalho tem de ser do storage do próprio tenant (vem da tela ou da config salva)
    if (values.headerMediaKey && !values.headerMediaKey.startsWith(`media/${tenantId}/`)) throw new BadRequestException('Arquivo do cabeçalho inválido.');
    const ctx = await this.interpolation.forContact(tenantId, contactId, extra?.vars ?? {}, { agentName: extra?.agentName });
    const fill = (v?: TemplateValues) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, interpolate(String(x ?? ''), ctx, undefined, { keepUnknown: false })]));
    try {
      const built = buildTemplateSend(definition, {
        header: fill(values.header),
        body: fill(values.body),
        buttons: fill(values.buttons),
        headerMedia: values.headerMediaKey ? { key: values.headerMediaKey, name: values.headerMediaName } : undefined,
      });
      return {
        type: 'text',
        text: built.text,
        template: built.template,
        ...(built.media && { mediaKey: built.media.key, media: { url: built.media.key, fileName: built.media.name }, systemMedia: built.media }),
      };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Encaminha uma mensagem para outras conversas. Cada envio é um `send` normal — mesma
   * quota, janela da Meta, posse da conversa ("responder = assumir") e ledger —, só marcado
   * como encaminhado. Falha numa conversa não impede as outras: devolve o que saiu e o que não.
   *
   * O que o provider não sabe mandar do jeito original vira texto: localização sai como link do
   * Maps, contato como nome + telefone, botões/lista como o texto da mensagem.
   */
  async forward(tenantId: string, author: Viewer, conversationId: string, messageId: string, targetIds: string[]) {
    const src = await this.prisma.message.findFirst({ where: { id: messageId, conversationId, internal: false, deletedAt: null, conversation: { tenantId } } });
    if (!src) throw new NotFoundException('Mensagem não encontrada');
    const input = this.forwardInput(tenantId, src);

    // o ConversationScopeGuard só olha `:id` (a origem); os destinos vêm no corpo e o recorte
    // por número fica aqui — conversa fora do escopo responde igual a inexistente
    const escopo = numberFilter(author);
    const deptEscopo = departmentWhere(author);
    const pedidos = [...new Set(targetIds)].filter((id) => id !== conversationId).slice(0, FORWARD_MAX_TARGETS);
    const visiveis = await this.prisma.conversation.findMany({ where: { id: { in: pedidos }, tenantId, ...(escopo && { numberId: escopo }), ...deptEscopo }, select: { id: true } });
    const ok = new Set(visiveis.map((v) => v.id));

    const sent: PresentedMessage[] = [];
    const failed: { conversationId: string; error: string }[] = [];
    for (const id of pedidos) {
      if (!ok.has(id)) { failed.push({ conversationId: id, error: 'Conversa não encontrada' }); continue; }
      try {
        // encaminhar não é digitar: "digitando…" simulado pelo tamanho do texto
        sent.push(await this.send(tenantId, author, id, { ...input, simulateTypingChars: (input.text ?? '').length }));
      } catch (err) {
        failed.push({ conversationId: id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { sent, failed };
  }

  private forwardInput(tenantId: string, m: Message): Parameters<ConversationsService['send']>[3] {
    if (m.type === 'sticker') {
      if (!m.mediaUrl || !m.mediaUrl.startsWith(`media/${tenantId}/`)) throw new BadRequestException('A figurinha ainda não está disponível para encaminhar.');
      // figurinha não leva texto
      return { type: 'sticker', mediaKey: m.mediaUrl, media: { url: m.mediaUrl, mimeType: m.mediaMime ?? 'image/webp', fileName: m.mediaName ?? undefined }, forwarded: true };
    }
    const media = ['image', 'video', 'audio', 'document'] as const;
    if ((media as readonly string[]).includes(m.type)) {
      // a mídia é reaproveitada do nosso storage; ainda baixando (ou falhou) não há o que mandar
      if (!m.mediaUrl || !m.mediaUrl.startsWith(`media/${tenantId}/`)) throw new BadRequestException('A mídia desta mensagem ainda não está disponível para encaminhar.');
      return {
        type: m.type as (typeof media)[number],
        text: m.text ?? undefined,
        mediaKey: m.mediaUrl,
        media: { url: m.mediaUrl, mimeType: m.mediaMime ?? undefined, fileName: m.mediaName ?? undefined },
        forwarded: true,
      };
    }
    const text = textoParaEncaminhar(m.text, m.content as unknown as MessageContent | null);
    if (!text) throw new BadRequestException('Esta mensagem não tem conteúdo para encaminhar.');
    return { type: 'text', text, forwarded: true };
  }

  /**
   * "Tentar novamente" numa mensagem com falha: volta para `pending` no FIM da fila da conversa
   * (`queueSeq` novo) e o prazo de expiração recomeça. A troca de status é condicional —
   * clique duplo não enfileira duas vezes. Sai pelo número da conversa; se a conversa mudou de
   * canal desde a falha, 409 em vez de mandar pelo número antigo.
   */
  async resend(tenantId: string, messageId: string) {
    const m = await this.prisma.message.findFirst({ where: { id: messageId, direction: 'out', status: 'failed', internal: false, deletedAt: null, conversation: { tenantId } }, include: { conversation: { include: { number: true } } } });
    if (!m) throw new NotFoundException('Mensagem não encontrada ou não está com falha');
    // compara com o número de ENVIO de agora (docs/troca-de-numero.md)
    const canal = await this.comCanal(m.conversation);
    if (m.numberId && m.numberId !== canal.numberId) {
      throw new ConflictException({ code: 'number_changed', message: `O canal desta conversa mudou para "${canal.number.label}". Envie a mensagem de novo.` });
    }
    if (canal.number.status !== 'connected') throw new BadRequestException(`O número "${canal.number.label}" está desconectado.`);
    // `externalId: null`: a falha pode ter vindo DEPOIS de o provider aceitar (status ERROR do
    // WhatsApp no webhook). Com o id antigo o worker achava que já tinha saído, só marcava
    // "enviada" e nada chegava ao contato — o reenvio tem de mandar de verdade.
    const r = await this.prisma.message.updateMany({ where: { id: m.id, status: 'failed' }, data: { status: 'pending', error: null, externalId: null } });
    if (r.count === 0) throw new ConflictException('Esta mensagem já foi reenviada.');
    const queueSeq = await requeueSeq(this.prisma, m.id);
    for (const seq of new Set([m.queueSeq, queueSeq ?? m.queueSeq])) await removeOutboundJob(this.outbound, { id: m.id, queueSeq: seq });
    await enqueueOutbound(this.outbound, { id: m.id, queueSeq: queueSeq ?? m.queueSeq });
    // ela passou para a frente: se a próxima da conversa já estava esperando a vez, quem sai agora é esta
    await promoteNext(this.prisma, this.outbound, m.conversationId);
    const updated = await this.prisma.message.findUniqueOrThrow({ where: { id: m.id }, include: MESSAGE_INCLUDE });
    this.gateway.emitMessage(tenantId, this.presenter.present(updated));
    return this.presenter.present(updated);
  }

  private byIdempotencyKey(conversationId: string, key: string) {
    return this.prisma.message.findUnique({ where: { conversationId_idempotencyKey: { conversationId, idempotencyKey: key } }, include: MESSAGE_INCLUDE });
  }

  /**
   * Cria a mensagem; se outra requisição com a mesma chave criou no mesmo instante (unique de
   * `conversationId + idempotencyKey`), devolve a dela em vez de duplicar.
   */
  private async createOnce<M>(conversationId: string, key: string | undefined, create: () => Promise<M>): Promise<{ fresh: true; message: M } | { fresh: false; message: Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }> }> {
    try {
      return { fresh: true, message: await create() };
    } catch (err) {
      if (!key || !(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
      const dup = await this.byIdempotencyKey(conversationId, key);
      if (!dup) throw err;
      return { fresh: false, message: dup };
    }
  }

  // ---------- apagar (docs/apagar-mensagens.md) ----------

  /** Atualiza a ficha do contato. Campo vazio limpa — o atendente apaga o que não vale mais. */
  async updateContact(tenantId: string, contactId: string, input: { name?: string; email?: string; address?: string; document?: string; note1?: string; note2?: string; resubscribe?: true }) {
    const { resubscribe, ...data } = input;
    const limpo = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, typeof v === 'string' && !v.trim() ? null : v?.trim()]),
    );
    // CPF/CNPJ guardado só com dígitos; tamanho errado é recusado (vira cobrança recusada no Asaas depois)
    if (typeof limpo.document === 'string') {
      const doc = limpo.document.replace(/\D/g, '');
      if (!isCpfCnpjLength(doc)) throw new BadRequestException('CPF precisa ter 11 dígitos e CNPJ, 14.');
      limpo.document = doc;
    }
    // contato inexistente (ou de outro cliente) é 404, não erro interno
    // nome digitado na ficha manda; apagado, volta a aceitar o do WhatsApp. Só conta se mudou:
    // a ficha manda o nome junto mesmo quando a pessoa só mexeu no e-mail
    if ('name' in limpo) {
      const atual = await this.prisma.contact.findFirst({ where: { id: contactId, tenantId }, select: { name: true } });
      if (atual && atual.name === limpo.name) delete limpo.name;
      else (limpo as Record<string, unknown>).nameSource = limpo.name ? 'manual' : 'whatsapp';
    }
    // descadastro só sai por pedido explícito (o contato pediu ao atendente para voltar a receber)
    if (resubscribe) limpo.optOutAt = null;
    const contact = await this.prisma.contact.update({ where: { id: contactId, tenantId }, data: limpo }).catch((err) => {
      if (String((err as { code?: string })?.code) === 'P2025') throw new NotFoundException('Contato não encontrado');
      throw err;
    });
    // a ficha aparece no cabeçalho do chat: avisa quem está com a conversa aberta
    const convs = await this.prisma.conversation.findMany({ where: { contactId, tenantId }, select: { id: true } });
    for (const c of convs) {
      const full = await this.prisma.conversation.findUniqueOrThrow({ where: { id: c.id } });
      this.gateway.emitConversation(tenantId, full);
    }
    return contact;
  }

  // ---------- robô pausado na conversa ----------

  // ---------- histórico (auditoria) ----------

  /** Atalho de `recordConversationEvent` com o client padrão. */
  private registrar(e: ConversationEventInput, db: Prisma.TransactionClient = this.prisma) {
    return recordConversationEvent(db, e);
  }

}

/**
 * Desde quando o contato espera resposta, ao chegar mais uma mensagem dele.
 *
 * Cinco mensagens seguidas são **uma** espera só, e quem mede o atraso é a primeira: trocar
 * pela mais recente zeraria o relógio a cada "oi?" do cliente — justamente quem está sendo
 * mais ignorado apareceria como o mais recente.
 */
export function inicioDaEspera(atual: Date | null, chegada: Date): Date {
  return atual ?? chegada;
}

/** Conteúdo estruturado → texto, para encaminhar o que o provider não manda no formato original. */
export function textoParaEncaminhar(text: string | null, content: MessageContent | null): string | undefined {
  if (content?.kind === 'location') {
    const titulo = [content.name, content.address].filter(Boolean).join(' — ');
    const link = `https://www.google.com/maps?q=${content.lat},${content.lng}`;
    return [text, titulo && `📍 ${titulo}`, link].filter(Boolean).join('\n');
  }
  if (content?.kind === 'contacts') {
    const linhas = content.contacts.map((c) => `👤 ${c.name}${c.phones.length ? `\n${c.phones.map((p) => `+${p.replace(/^\+/, '')}`).join('\n')}` : ''}`);
    return [text, ...linhas].filter(Boolean).join('\n\n');
  }
  return text?.trim() || undefined;
}

