import { CONTENT_MAX_DELAY_SEC, type ContentItem } from '@atendo/shared';

/** Fila do motor de fluxos e os jobs que passam por ela. */
export const QUEUE_FLOWS = 'flows';
/** `until` (ISO, opcional): só vale se o run ainda espera com esse `waitUntil` — o job reagendado ao continuar uma pausa não pode adiantar outra espera. */
export interface FlowResumeJob { runId: string; until?: string }
/** Fim automático da pausa do robô. `pausedAt` (ISO) identifica a pausa: pausar de novo invalida o job antigo. */
export interface BotUnpauseJob { conversationId: string; tenantId: string; pausedAt: string }
/**
 * Tempo limite de resposta (Salvar/Menu). `until` (ISO) identifica a espera: só vale se o run
 * ainda está esperando no mesmo nó com o mesmo `waitUntil` — resposta, nova tentativa ou parada
 * no meio tornam o job antigo inofensivo.
 */
export interface ReplyTimeoutJob { runId: string; nodeId: string; until: string }
/** Intervalo entre mensagens automáticas (boas-vindas, faixa de horário): o resto da sequência, já interpolado. */
/** `waited`: o atraso do 1º item já foi esperado (vira só piso desde a entrega anterior). */
export interface AutoContentJob { conversationId: string; items: ContentItem[]; waited?: boolean }
/**
 * Nova tentativa do bloco Agente quando a IA está no limite do plano grátis (docs/15-ia.md#gemini-e-o-plano-grátis).
 * `token` = `vars._aiRetry`: só vale se o run ainda espera no mesmo nó e ninguém rodou o agente nesse meio-tempo.
 */
export interface AiRetryJob { runId: string; nodeId: string; token: string }
export type FlowJob = FlowResumeJob | BotUnpauseJob | ReplyTimeoutJob | AutoContentJob | AiRetryJob;

/** Atraso antes de um item do Conteúdo, em segundos (0 a CONTENT_MAX_DELAY_SEC). */
export const contentDelaySec = (it: ContentItem) => Math.min(CONTENT_MAX_DELAY_SEC, Math.max(0, Number(it.delay) || 0));
