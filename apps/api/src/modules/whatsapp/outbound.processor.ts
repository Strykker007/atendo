import { InjectQueue, Processor } from '@nestjs/bullmq';
import { DelayedError, UnrecoverableError } from 'bullmq';
import type { Job, Queue } from 'bullmq';
import type { Message } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ProviderRegistry } from './providers/provider.registry';
import { NumbersService } from './numbers.service';
import { UsageService } from '../billing/usage.service';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { QUEUE_OUTBOUND, type OutboundJob } from './queues';
import { resolveSendLimits, SEND_RETRY, type OutboundMessage, type MessageType, type SendLimits, type SendProvider, type TypingSpeed } from '@atendo/shared';
import { StorageService } from '../../common/storage/storage.service';
import { MessagePresenter } from '../conversations/message-presenter';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { enrichContext } from '../../common/observability/request-context';
import { SendPacer } from './send-pacer';
import { countsTowardDailyLimit } from './sending-policy';
import { isTransientSendError, ProviderTimeoutError, retryDelayMs } from './providers/provider-error';

/** timeouts seguidos no mesmo número que indicam sessão travada para envio (doc 04) */
const SEND_TIMEOUTS_TO_RESTART = 3;
import { expiredReason, headOf, holdForProtection, planSend, promoteNext, releaseHeld } from './send-queue';
import { humanTiming, typingMs, warmupPhase } from './number-warmup';
import type { NumberContext } from './providers/provider.interface';

/**
 * Único lugar que entrega mensagens ao provider (docs/envio.md). Recebe mensagens já
 * persistidas como `pending` e, nesta ordem: confere a vez na conversa, pausa se o número
 * caiu, expira o que ficou tempo demais na fila, reserva o ritmo (número + conversa) e envia.
 * Retry só para erro transitório, com backoff exponencial e jitter (`send-jitter`).
 */
/** Automática de conversa encerrada (despedida, agradecimento) só espera o teto até aqui; depois é descartada. */
export const CLOSED_AUTO_MAX_DELAY_MS = 15 * 60_000;
export const CLOSED_AUTO_DROPPED = 'Não enviada: era a mensagem automática de uma conversa já encerrada e o limite de proteção do número a atrasaria mais de 15 min — o cliente já tinha saído.';

@Processor(QUEUE_OUTBOUND, {
  concurrency: 20,
  settings: { backoffStrategy: (attemptsMade: number) => retryDelayMs(attemptsMade, SEND_RETRY) },
})
export class OutboundProcessor extends TrackedWorkerHost<OutboundJob> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
    private readonly numbers: NumbersService,
    private readonly usage: UsageService,
    private readonly gateway: ConversationsGateway,
    private readonly storage: StorageService,
    private readonly presenter: MessagePresenter,
    private readonly pacer: SendPacer,
    @InjectQueue(QUEUE_OUTBOUND) private readonly outboundQueue: Queue<OutboundJob>,
  ) {
    super(QUEUE_OUTBOUND);
  }

  protected async handle(job: Job<OutboundJob>, token?: string) {
    const message = await this.prisma.message.findUnique({
      where: { id: job.data.messageId },
      include: { conversation: { include: { contact: true } }, author: { select: { typingSpeed: true } } },
    });
    // apagada antes de sair (docs/apagar-mensagens.md): o cancelamento grava `failed` junto; isto é a 2ª barreira
    if (!message || message.status !== 'pending' || message.internal || message.deletedAt) return;
    const tenantId = message.conversation.tenantId;
    enrichContext({ tenantId });
    // Já foi entregue ao provider numa tentativa anterior (ex.: falhou só a contabilidade):
    // NUNCA reenviar — o cliente receberia em dobro. Só conserta o status.
    if (message.externalId) {
      const fixed = await this.prisma.message.update({ where: { id: message.id }, data: { status: 'sent', error: null } });
      this.gateway.emitMessage(tenantId, this.presenter.present(fixed));
      return this.next(message.conversationId);
    }

    // sai pelo número gravado na mensagem (o validado no envio), nunca por outro;
    // mensagens anteriores à coluna caem no número da conversa
    const numberId = message.numberId ?? message.conversation.numberId;
    const num = await this.prisma.whatsAppNumber.findUniqueOrThrow({
      where: { id: numberId },
      select: { id: true, tenantId: true, provider: true, status: true, sendDelay: true, sendDailyLimit: true, warmupStartedAt: true, sendLimits: true, sessionStartedAt: true },
    });
    if (num.tenantId !== tenantId) {
      const reason = 'Número de outro cliente — envio bloqueado';
      this.log.error(`${reason}: mensagem ${message.id}, número ${numberId}`);
      await this.fail(message, tenantId, reason);
      throw new UnrecoverableError(reason);
    }
    const limits = resolveSendLimits(num.provider as SendProvider, num.sendLimits as Partial<SendLimits> | null);

    // ---- vez na conversa, conexão e prazo ----
    const plan = planSend({
      now: Date.now(),
      message,
      head: await headOf(this.prisma, message.conversationId),
      numberStatus: num.status,
      maxQueueAgeMin: limits.maxQueueAgeMin,
    });
    switch (plan.action) {
      case 'skip':
        return;
      case 'expire':
        this.log.warn(`Envio ${message.id} expirou na fila (número ${num.id} ${num.status})`);
        await this.fail(message, tenantId, plan.reason);
        return this.next(message.conversationId);
      case 'wait_turn':
        // a da frente está viva (segurada pela proteção, não presa): esta também não envelhece
        if (!plan.staleHead && num.status === 'connected') await holdForProtection(this.prisma, message, Date.now());
        if (plan.staleHead) {
          // a da frente ficou presa (ex.: job perdido): expira para não travar a conversa
          const stale = await this.prisma.message.updateMany({ where: { id: plan.staleHead, status: 'pending' }, data: { status: 'failed', error: expiredReason(limits.maxQueueAgeMin) } });
          if (stale.count) {
            const m = await this.prisma.message.findUnique({ where: { id: plan.staleHead } });
            if (m) this.gateway.emitMessage(tenantId, this.presenter.present(m));
          }
        }
        if (plan.releaseHead && (await releaseHeld(this.prisma, this.outboundQueue, plan.releaseHead))) {
          this.log.log(`Conversa ${message.conversationId}: automática ${plan.releaseHead} liberada do teto — atendente esperando atrás (envio ${message.id})`);
        }
        return this.later(job, token, Date.now() + plan.delayMs, job.data);
      case 'pause':
        // número desconectado: não insiste no provider. A vaga reservada é descartada — ao
        // reconectar, cada envio reserva de novo e sai no ritmo, não tudo de uma vez.
        this.log.debug(`Envio ${message.id} pausado: número ${num.id} ${num.status}`);
        return this.later(job, token, Date.now() + plan.delayMs, { messageId: job.data.messageId, minGapMs: job.data.minGapMs });
    }

    // ---- humanização: o robô "lê" antes de começar a digitar ----
    // tempo de reação contado da última mensagem do contato (na 2ª mensagem seguida já passou);
    // esperado com o job adiado, sem segurar o worker. Ver humanTiming.
    const automatico = !message.authorId && num.provider !== 'meta';
    const humano = automatico ? humanTiming((message.text ?? '').length) : null;
    if (humano && !job.data.reacted && !job.data.pacedUntil && message.conversation.lastInboundAt) {
      const wait = humano.reactMs - (Date.now() - message.conversation.lastInboundAt.getTime());
      if (wait > 0) return this.later(job, token, Date.now() + wait, { ...job.data, reacted: true });
    }

    // ---- proteção do número (bloqueio/banimento) ----
    // teto do dia e aquecimento valem só para envio proativo; resposta de atendimento nunca trava
    // janela do número por onde ESTA mensagem sai: conversa que trocou de número tem a do canal
    // (docs/troca-de-numero.md); saindo por outro que não o canal, conta como proativa
    const cv = message.conversation;
    const janela = !cv.channelChangedAt ? cv.lastInboundAt : num.id === (cv.channelNumberId ?? cv.numberId) ? cv.channelLastInboundAt : null;
    const proativo = countsTowardDailyLimit(janela);
    const day = proativo ? await this.pacer.dailyStatus(num) : { ok: true as const };
    if (!day.ok) {
      // teto do dia: não adianta tentar de novo hoje, então nada de retry
      this.log.warn(`Número ${num.id}: ${day.reason}`, { sent: day.sent, limit: day.limit });
      await this.fail(message, tenantId, day.reason!);
      await this.next(message.conversationId);
      throw new UnrecoverableError(day.reason!);
    }
    // aquecimento da sessão (QR lido há < 72h): poucos contatos NOVOS por hora; quem já recebeu
    // nesta hora segue direto. Não reserva vaga: volta para a fila e tenta de novo na hora certa.
    const aquecendo = warmupPhase(num);
    if (aquecendo && !job.data.pacedUntil) {
      const wait = await this.pacer.claimWarmupConversation(num.id, message.conversation.contactId, aquecendo.newConvPerHour);
      if (wait > 0) {
        this.log.warn(`Número ${num.id} aquecendo (fase ${aquecendo.phase}, ${aquecendo.newConvPerHour} contatos novos/h): envio ${message.id} adiado ${Math.round(wait / 1000)}s`);
        await holdForProtection(this.prisma, message, Date.now() + wait);
        return this.later(job, token, Date.now() + wait, { messageId: job.data.messageId, minGapMs: job.data.minGapMs });
      }
    }
    // reserva a vaga uma única vez; nas reentradas o job já tem a dele
    if (!job.data.pacedUntil) {
      // sem autor = automático (fluxo, boas-vindas, lembrete, campanha): espaçamento de 4–10 s e teto por hora
      const automated = !message.authorId;
      // aquecendo: o robô tem teto por hora menor (o menor entre a fase e o configurado na conexão);
      // liberada por um atendente esperando atrás: sem teto por hora (0 = sem teto), só o espaçamento
      const ritmo = job.data.released ? { ...limits, autoPerHour: 0 } : aquecendo ? { ...limits, autoPerHour: Math.min(limits.autoPerHour, aquecendo.autoPerHour) } : limits;
      // a vaga antiga no teto (até 1 h à frente) sai da conta; a nova é reservada logo abaixo
      if (job.data.released) await this.pacer.forget({ numberId: num.id, conversationId: message.conversationId, messageId: message.id });
      const { waitMs, burst, autoCapped } = await this.pacer.reserve({ numberId: num.id, conversationId: message.conversationId, messageId: message.id, profile: num.sendDelay, limits: ritmo, minGapMs: job.data.minGapMs, automated, provider: num.provider, warmupGapMs: aquecendo?.minGapMs });
      if (autoCapped) this.log.warn(`Número ${num.id}: teto de ${ritmo.autoPerHour} automáticas/h atingido, envio ${message.id} adiado ${Math.round(waitMs / 1000)}s`);
      if (burst) this.log.warn(`Rajada na conversa ${message.conversationId}: envio ${message.id} adiado ${Math.round(waitMs / 1000)}s (limite ${limits.convBurstMax}/${limits.convBurstWindowSec}s)`);
      if (waitMs > 0) {
        const until = Date.now() + waitMs;
        // despedida de conversa já encerrada que só sairia muito depois (teto de automáticas): o
        // cliente já foi embora — descarta em vez de chegar fora de hora. Nada depois dela na conversa
        // depende disto (encerrada), então a ordem não muda; e o número manda menos.
        if (autoCapped && message.conversation.status === 'closed' && until - message.createdAt.getTime() > CLOSED_AUTO_MAX_DELAY_MS) {
          await this.pacer.forget({ numberId: num.id, conversationId: message.conversationId, messageId: message.id });
          this.log.warn(`Número ${num.id}: automática ${message.id} de conversa encerrada descartada (sairia ${Math.round((until - message.createdAt.getTime()) / 60_000)} min depois)`);
          await this.fail(message, tenantId, CLOSED_AUTO_DROPPED);
          return this.next(message.conversationId);
        }
        await holdForProtection(this.prisma, message, until);
        this.log.debug(`Envio ${message.id} adiado ${waitMs}ms (perfil ${num.sendDelay})`);
        // devolve o job para a fila com atraso em vez de segurar o worker parado
        return this.later(job, token, until, { ...job.data, pacedUntil: until });
      }
    }

    const ctx = await this.numbers.context(numberId);
    const provider = this.registry.get(ctx.provider);
    const raw = (message.raw ?? {}) as { template?: OutboundMessage['template']; interactive?: OutboundMessage['interactive']; pix?: OutboundMessage['pix']; body?: string; voice?: boolean; simulateTypingChars?: number; mentions?: string[] };
    // envio do atendente que ninguém digitou (resposta rápida, encaminhada, agendada, só mídia):
    // "digitando…" pelo tempo de escrever o texto, sem a reação (ele já está na conversa)
    // na velocidade de digitação daquele atendente (Equipe → editar)
    const simulado = message.authorId && num.provider !== 'meta' && typeof raw.simulateTypingChars === 'number' ? humanTiming(raw.simulateTypingChars, Math.random, message.author?.typingSpeed as TypingSpeed).typingMs : undefined;

    const outbound: OutboundMessage = {
      to: message.conversation.contact.phone,
      type: message.type as MessageType,
      // interativo: o provider recebe o corpo original + opções (o texto numerado é só para o histórico)
      text: raw.interactive ? raw.body : (message.text ?? undefined),
      interactive: raw.interactive,
      pix: raw.pix,
      mentions: raw.mentions,
      media: message.mediaUrl ? { url: message.mediaUrl, mimeType: message.mediaMime ?? undefined, fileName: message.mediaName ?? undefined, caption: message.text ?? undefined, voice: raw.voice } : undefined,
      quotedExternalId: message.quotedId ?? undefined,
      template: raw.template,
      // humanização: o automático aparece "digitando…" pelo tempo que uma pessoa levaria para
      // escrever o texto (o atendente já digitou de verdade); mídia sem texto usa o "gravando" curto
      typingMs: humano ? (message.text ? humano.typingMs : typingMs(0)) : simulado,
    };

    // humanização: quem responde está online (sem isto o "digitando" não aparece — a instância
    // conecta offline) e leu antes — marca como lida a última recebida da conversa
    if (num.provider !== 'meta') {
      await this.numbers.markOnline(numberId);
      await this.markLastInboundRead(provider, ctx, message.conversationId, message.conversation.contact.phone);
    }

    let result;
    try {
      // mídia do nosso storage vai como binário; o provider decide como entregar (base64 / upload)
      const media = message.mediaUrl && !message.mediaUrl.startsWith('http')
        ? { ...(await this.storage.get(message.mediaUrl)), fileName: message.mediaName ?? undefined }
        : undefined;
      result = await provider.send(ctx, outbound, media);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Sessão caiu por baixo ("Connection Closed"): reinicia a instância e deixa o retry tentar de novo
      // uma vez por número a cada 2 min (claimRestart), não uma por envio que falhou
      if (/connection closed/i.test(error) && provider.restart && await this.numbers.claimRestart(ctx.numberId)) {
        this.log.warn(`Número ${ctx.numberId}: sessão zumbi, reiniciando instância`);
        await provider.restart(ctx).catch(() => undefined);
      }
      // Sessão que recebe mas não envia (todo envio estoura o prazo, sem "Connection Closed"):
      // a partir do 3º timeout seguido no número, reinicia a instância — mesma vaga de 2 min
      if (err instanceof ProviderTimeoutError && provider.restart) {
        const seguidos = await this.numbers.noteSendTimeout(ctx.numberId);
        if (seguidos >= SEND_TIMEOUTS_TO_RESTART && await this.numbers.claimRestart(ctx.numberId)) {
          this.log.warn(`Número ${ctx.numberId}: ${seguidos} envios seguidos sem resposta, reiniciando instância`);
          await this.numbers.clearSendTimeouts(ctx.numberId);
          await provider.restart(ctx).catch(() => undefined);
        }
      }
      const transient = isTransientSendError(err);
      const last = !transient || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (last) {
        await this.fail(message, tenantId, error);
        await this.next(message.conversationId);
        // permanente: falha na hora, sem gastar tentativas
        throw transient ? err : new UnrecoverableError(error);
      }
      this.log.warn(`Envio ${message.id}: erro transitório, nova tentativa (${job.attemptsMade + 1}/${job.opts.attempts}): ${error}`);
      // a nova tentativa reserva o ritmo de novo
      await job.updateData({ messageId: job.data.messageId, minGapMs: job.data.minGapMs });
      throw err;
    }

    // A partir daqui a mensagem JÁ FOI ENTREGUE. Erro de contabilidade não pode marcar falha
    // nem provocar retry (que reenviaria). Grava o externalId primeiro, o resto é best-effort.
    const updated = await this.prisma.message.update({
      where: { id: message.id },
      data: { status: result.status, externalId: result.externalId, error: null },
    });
    if (proativo) await this.pacer.countSend(num.id).catch(() => undefined);
    if (num.provider !== 'meta') await this.numbers.clearSendTimeouts(num.id);
    // o intervalo até o próximo envio conta da entrega, não da reserva (mídia lenta não "gasta" o intervalo)
    await this.pacer.delivered({ numberId: num.id, conversationId: message.conversationId, profile: num.sendDelay, limits }).catch((err) => this.log.warn(`ritmo pós-envio não gravado: ${err instanceof Error ? err.message : err}`));
    this.gateway.emitMessage(ctx.tenantId, this.presenter.present(updated));
    try {
      await this.usage.record({
        tenantId: ctx.tenantId,
        numberId: ctx.numberId,
        messageId: message.id,
        provider: ctx.provider,
        direction: 'out',
        billingCategory: result.billingCategory,
        contactId: message.conversation.contactId,
      });
    } catch (err) {
      this.log.error(`Uso não registrado para ${message.id} (mensagem foi entregue): ${err instanceof Error ? err.message : err}`);
    }
    await this.next(message.conversationId);
  }

  /** Marca a última recebida da conversa como lida no provider (uma vez por mensagem). Nunca derruba o envio. */
  private async markLastInboundRead(provider: { markRead(ctx: NumberContext, id: string, phone?: string): Promise<void> }, ctx: NumberContext, conversationId: string, phone: string) {
    try {
      // a recebida pelo MESMO número do envio: o id de uma mensagem de outro número não existe
      // para este (conversa que trocou de número, docs/troca-de-numero.md). Sem número = antiga, do número da conversa
      const last = await this.prisma.message.findFirst({ where: { conversationId, direction: 'in', externalId: { not: null }, OR: [{ numberId: ctx.numberId }, { numberId: null }] }, orderBy: { createdAt: 'desc' }, select: { externalId: true } });
      if (last?.externalId && (await this.pacer.shouldMarkRead(conversationId, last.externalId))) await provider.markRead(ctx, last.externalId, phone);
    } catch (err) {
      this.log.debug(`marcar como lida: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Devolve o job para a fila até `until` (não conta como tentativa). */
  private async later(job: Job<OutboundJob>, token: string | undefined, until: number, data: OutboundJob): Promise<never> {
    await job.updateData(data);
    await job.moveToDelayed(until, token);
    throw new DelayedError();
  }

  private async fail(message: Message, tenantId: string, error: string) {
    const failed = await this.prisma.message.update({ where: { id: message.id }, data: { status: 'failed', error } });
    this.gateway.emitMessage(tenantId, this.presenter.present(failed));
  }

  /** Chama a próxima da conversa. Falhar aqui só atrasa (ela se reavalia sozinha). */
  private async next(conversationId: string) {
    await promoteNext(this.prisma, this.outboundQueue, conversationId).catch((err) => this.log.warn(`promoção da fila falhou: ${err instanceof Error ? err.message : err}`));
  }
}
