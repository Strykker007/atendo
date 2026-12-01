import { Injectable, Logger } from '@nestjs/common';

/** Fluxo de encerramento a disparar: quem fecha a conversa escolhe; quem roda é o módulo de fluxos. */
export type CloseFlowHandler = (tenantId: string, conversationId: string, flowId: string) => Promise<unknown>;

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

  onCloseFlow(handler: CloseFlowHandler) {
    this.closeFlow = handler;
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
