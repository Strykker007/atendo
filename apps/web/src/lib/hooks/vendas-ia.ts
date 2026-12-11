'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { SaleCheckView, SalesAiUsage, SalesHelp, SalesHelpTurn, SalesSignal } from '@atendo/shared';
import { api } from '../api';
import { useHasFeature } from './fluxos';

/**
 * IA de vendas (docs/ia-vendas.md). A API só devolve o que a pessoa pode ver: as conversas dela;
 * para quem acompanha a equipe, as da equipe dentro do alcance.
 */
export function useSalesSignals() {
  const { has } = useHasFeature('sales_ai');
  return useQuery({
    queryKey: ['sales-signals'],
    queryFn: () => api<SalesSignal[]>('/sales-ai/signals'),
    enabled: has,
    // o socket avisa quando a análise termina (`sales_signal`); a consulta periódica é só a rede de segurança
    refetchInterval: 60_000,
    staleTime: 20_000,
    select: (rows) => new Map(rows.map((r) => [r.conversationId, r])),
  });
}

export function useConversationSales(conversationId: string | null) {
  const { has } = useHasFeature('sales_ai');
  return useQuery({
    queryKey: ['sales-conversation', conversationId],
    queryFn: () => api<{ off?: boolean; contactOff?: boolean; signal: SalesSignal | null; checks: SaleCheckView[] }>(`/sales-ai/conversations/${conversationId}`),
    enabled: has && !!conversationId,
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
}

/** Ligar/desligar na empresa e "Não é venda" por contato (docs/ia-vendas.md#ligar-e-desligar). */
export function useSalesSettings() {
  const { has } = useHasFeature('sales_ai');
  return useQuery({ queryKey: ['sales-settings'], queryFn: () => api<{ on: boolean }>('/sales-ai/settings'), enabled: has, staleTime: 5 * 60_000 });
}
export function useSaveSalesSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => api<{ on: boolean }>('/sales-ai/settings', { method: 'PUT', body: JSON.stringify({ on }) }),
    onSuccess: (d) => { qc.setQueryData(['sales-settings'], d); qc.invalidateQueries({ queryKey: ['sales-signals'] }); qc.invalidateQueries({ queryKey: ['sales-conversation'] }); },
  });
}
export function useSalesContactOff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, off }: { conversationId: string; off: boolean }) => api<{ contactOff: boolean }>(`/sales-ai/conversations/${conversationId}/contact-off`, { method: 'PUT', body: JSON.stringify({ off }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['sales-signals'] }); qc.invalidateQueries({ queryKey: ['sales-conversation'] }); },
  });
}

export type SaleCheckFilter = 'pending' | 'reviewed' | 'all';
export const useSaleChecks = (status: SaleCheckFilter) =>
  useQuery({ queryKey: ['sale-checks', status], queryFn: () => api<SaleCheckView[]>(`/sales-ai/checks?status=${status}`) });

export const useSaleSummary = (days: number) =>
  useQuery({ queryKey: ['sale-summary', days], queryFn: () => api<{ days: number; confirmed: number; doubtful: number; noPurchase: number; pending: number }>(`/sales-ai/summary?days=${days}`) });

export function useReviewSaleCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'confirmed' | 'rejected'; note?: string }) =>
      api<SaleCheckView>(`/sales-ai/checks/${id}/review`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sale-checks'] });
      qc.invalidateQueries({ queryKey: ['sale-summary'] });
      qc.invalidateQueries({ queryKey: ['sales-conversation'] });
    },
  });
}

/** "Pedir ajuda à IA" (docs/ia-vendas.md#pedir-ajuda): conselho + mensagem pronta. Nada é enviado. */
export function useSalesHelp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, question, history }: { conversationId: string; question?: string; history?: SalesHelpTurn[] }) =>
      api<SalesHelp>(`/sales-ai/conversations/${conversationId}/help`, { method: 'POST', body: JSON.stringify({ question: question?.trim() || undefined, history: history?.length ? history : undefined }) }),
    // gastou uma interação: o medidor atualiza
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales-usage'] }),
  });
}

/** Consumo de IA do mês (docs/ia-vendas.md#consumo): interações para todos; custo e teto só para o gestor. */
export function useSalesUsage(enabled = true) {
  const { has } = useHasFeature('sales_ai');
  return useQuery({ queryKey: ['sales-usage'], queryFn: () => api<SalesAiUsage>('/sales-ai/usage'), enabled: has && enabled, staleTime: 60_000 });
}

/** Conversas com análise na fila agora (socket `sales_signal` com `pending`): a faixa mostra "Analisando…". */
export const SALES_PENDING_KEY = ['sales-pending'];
export function useSalesPending(conversationId: string) {
  const qc = useQueryClient();
  return useQuery({ queryKey: SALES_PENDING_KEY, queryFn: () => qc.getQueryData<string[]>(SALES_PENDING_KEY) ?? [], staleTime: Infinity, select: (l) => l.includes(conversationId) });
}
