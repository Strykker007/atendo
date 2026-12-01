/**
 * Modo da conversa — fonte ÚNICA da regra (docs/contatos-isentos.md; docs/plano-arquitetura.md, Fase 4).
 *
 * - `ticket`: atendimento comum (fila, dono, encerramento, relatório);
 * - `exempt`: isento — segue a fila, mas fica fora dos relatórios;
 * - `free`: conversa livre — aberta, sem dono, ninguém assume nem encerra; fora dos relatórios;
 * - `free_reported`: livre que conta no relatório de volume e mensagens (número "livre com relatório").
 *
 * É DERIVADO das colunas (`ticketExempt`, `freeReported`, `status`, dono), não guardado: uma coluna
 * "modo" teria de ser mantida em cada caminho que muda status ou dono (assumir, transferir,
 * encerrar, reabrir, entrada…) e um esquecido deixaria conversa "livre" com dono. O filtro do banco
 * equivalente (`LIVRE` na API) tem teste garantindo que diz o mesmo que esta função.
 */
export type ConversationMode = 'ticket' | 'exempt' | 'free' | 'free_reported';

export interface ConversationModeFields {
  ticketExempt?: boolean | null;
  freeReported?: boolean | null;
  status: string;
  /** dono: id (API) ou objeto (painel) — basta dizer se existe */
  assigneeId?: string | null;
  assignee?: unknown;
}

export function conversationModeOf(c: ConversationModeFields): ConversationMode {
  if (!c.ticketExempt) return 'ticket';
  const semDono = !c.assigneeId && !c.assignee;
  if (c.status === 'in_progress' && semDono) return c.freeReported ? 'free_reported' : 'free';
  return 'exempt';
}

/** Conversa livre (com ou sem relatório): sem fila, sem dono, sem encerrar. */
export const isFreeConversation = (c: ConversationModeFields) => conversationModeOf(c).startsWith('free');
