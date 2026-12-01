'use client';

export const section = 'rounded-2xl bg-panel border border-line p-4 space-y-3';

/** Itens de um arquivo exportado: individual, lote ou o envelope `{portable}`. */
export function itemsOf<T>(raw: unknown, kind: string): T[] {
  const o = ((raw as { portable?: unknown })?.portable ?? raw) as { atendo?: string; items?: unknown[] } | null;
  if (o?.atendo === `${kind}-bundle` && Array.isArray(o.items)) return o.items as T[];
  if (o?.atendo === kind) return [o as T];
  throw new Error(({ flow: 'Este arquivo não é uma exportação de fluxos.', 'ai-agent': 'Este arquivo não é uma exportação de agentes de IA.', 'ticket-type': 'Este arquivo não é uma exportação de tipos de ticket.' } as Record<string, string>)[kind] ?? 'Este arquivo não é uma exportação de respostas rápidas.');
}

/** nomes sugeridos para atendimento sem venda (condomínio, suporte…) */
export const SERVICE_LABELS = { wonLabel: 'Resolvido', lostLabel: 'Não resolvido' };
