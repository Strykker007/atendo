import { Injectable, Logger } from '@nestjs/common';

/** Fluxo de encerramento a disparar: quem fecha a conversa escolhe; quem roda é o módulo de fluxos. */
export type CloseFlowHandler = (tenantId: string, conversationId: string, flowId: string) => Promise<unknown>;
/** Mensagem do contato (não de grupo) já gravada — a IA de vendas reclassifica (docs/ia-vendas.md). */
export type InboundHandler = (tenantId: string, conversationId: string) => Promise<unknown>;
/** Mensagem escrita por uma pessoa no painel já gravada — a IA de vendas reavalia o vendedor (docs/ia-vendas.md). */
export type OutboundHandler = (tenantId: string, conversationId: string) => Promise<unknown>;
/** Atendimento encerrado como "comprou" por uma pessoa — a IA de vendas confere (docs/ia-vendas.md). */
export type WonHandler = (tenantId: string, conversationId: string) => Promise<unknown>;

/**
 * Ganchos que o módulo de conversas oferece a quem está ACIMA dele (docs/plano-arquitetura.md, Fase 3).
 *
 * Conversas não pode importar o módulo de fluxos (fluxos já depende de conversas): ao encerrar com
 * fluxo de encerramento, o controller chama `runCloseFlow` e o módulo de fluxos — que se registra
 * aqui ao subir — faz o resto. Sem handler registrado (processo sem o módulo de fluxos), não faz nada.
 */
@Injectable()
export class ConversationHooks {
  private readonly log = new Logger(ConversationHooks.name);
  private closeFlow?: CloseFlowHandler;
  private inboundHandlers: InboundHandler[] = [];
  private wonHandlers: WonHandler[] = [];
  private outboundHandlers: OutboundHandler[] = [];

  onCloseFlow(handler: CloseFlowHandler) {
    this.closeFlow = handler;
  }

  onInbound(handler: InboundHandler) {
    this.inboundHandlers.push(handler);
  }

  onWon(handler: WonHandler) {
    this.wonHandlers.push(handler);
  }

  onOutbound(handler: OutboundHandler) {
    this.outboundHandlers.push(handler);
  }

  /** Avisa quem se inscreveu. Nunca derruba a ingestão nem o encerramento. */
  async inbound(tenantId: string, conversationId: string) {
    for (const h of this.inboundHandlers) await h(tenantId, conversationId).catch((err) => this.log.warn(`gancho de mensagem (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  async outbound(tenantId: string, conversationId: string) {
    for (const h of this.outboundHandlers) await h(tenantId, conversationId).catch((err) => this.log.warn(`gancho de resposta (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  async won(tenantId: string, conversationId: string) {
    for (const h of this.wonHandlers) await h(tenantId, conversationId).catch((err) => this.log.warn(`gancho de venda (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  /** Dispara o fluxo de encerramento. Falha não derruba o encerramento (como antes: `.catch`). */
  async runCloseFlow(tenantId: string, conversationId: string, flowId: string) {
    if (!this.closeFlow) {
      this.log.warn(`fluxo de encerramento ${flowId} não disparou: módulo de fluxos não registrado`);
      return;
    }
    await this.closeFlow(tenantId, conversationId, flowId).catch((err) => this.log.warn(`fluxo de encerramento ${flowId} (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }
}
