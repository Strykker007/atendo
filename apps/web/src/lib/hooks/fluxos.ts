'use client';
/** Fluxos de automação. */
'use client';
import { keepPreviousData, useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, getAccessToken, onAccessToken } from '../api';
import type { BillingCycle, ConversationStatus, PlanFeature, PlanLimits, FlowDefinition, FlowTrigger, PortableFlow, PortableFlowBundle } from '@atendo/shared';
import { invConv, soDaUnidade, useConversationCompany, useUsage } from './core';
import type { Company } from './empresas';

// ---- Fluxos de automação ----
export interface FlowSummary { id: string; name: string; description: string | null; isActive: boolean; showInChat: boolean; /** aparece no modal de encerramento */ showOnClosing: boolean; /** ordem da lista (arrastar) */ position: number; /** unidade dona; null = todas (docs/empresas.md#o-que-é-de-cada-unidade) */ companyId?: string | null; trigger: FlowTrigger; updatedAt: string; _count: { runs: number } }
/** `mediaUrls`: link assinado de cada anexo do Conteúdo (só na leitura de um fluxo). */
export interface Flow { id: string; name: string; description: string | null; isActive: boolean; showInChat: boolean; showOnClosing: boolean; companyId?: string | null; trigger: FlowTrigger; definition: FlowDefinition; updatedAt: string; mediaUrls?: Record<string, string>; /** optimistic locking: mandar no PATCH do editor */ version: number }
/** `paused` = congelado pelo atendente; `pausedFrom` é para onde volta ao continuar. */
export interface ActiveRun { id: string; status: 'running' | 'waiting' | 'paused'; pausedFrom?: 'running' | 'waiting' | null; currentNodeId: string | null; flow: { id: string; name: string; system?: string | null }; startedAt: string; waitUntil: string | null }
export interface FlowRuns { byStatus: Record<string, number>; recent: { id: string; status: string; startedAt: string; endedAt: string | null; error: string | null; contact: { name: string | null; phone: string }; conversationId: string }[] }

export const useFlows = () => useQuery({ queryKey: ['flows'], queryFn: () => api<FlowSummary[]>('/flows'), retry: false });
/** Fluxos que valem na conversa: os gerais e os da unidade do número dela (docs/empresas.md#o-que-é-de-cada-unidade). */
export function useConversationFlows(conversationId: string | null | undefined) {
  const q = useFlows();
  const unidade = useConversationCompany(conversationId);
  const data = useMemo(() => soDaUnidade(q.data, unidade), [q.data, unidade]);
  return { ...q, data };
}
export const useFlow = (id: string | null) => useQuery({ queryKey: ['flow', id], enabled: !!id && id !== 'novo', queryFn: () => api<Flow>(`/flows/${id}`) });
export const useFlowRuns = (id: string | null) => useQuery({ queryKey: ['flow-runs', id], enabled: !!id && id !== 'novo', queryFn: () => api<FlowRuns>(`/flows/${id}/runs`) });
const invFlows = (qc: ReturnType<typeof useQueryClient>) => () => { qc.invalidateQueries({ queryKey: ['flows'] }); qc.invalidateQueries({ queryKey: ['flow'] }); };
/**
 * Ordem da lista por arraste: a lista já reordenada vai direto para o cache (não "pula de volta"
 * enquanto a API responde) e só os ids vão para a API. Recusou, recarrega do servidor.
 */
export const useReorderFlows = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (list: FlowSummary[]) => api('/flows/reorder', { method: 'PATCH', body: JSON.stringify({ ids: list.map((f) => f.id) }) }),
    onMutate: async (list) => {
      await qc.cancelQueries({ queryKey: ['flows'] });
      qc.setQueryData<FlowSummary[]>(['flows'], list.map((f, position) => ({ ...f, position })));
    },
    onError: () => qc.invalidateQueries({ queryKey: ['flows'] }),
  });
};
/** Resultado do "Testar" do bloco API externa (`POST /flows/test-http`). */
export interface HttpTestResult {
  ok: boolean;
  status: number;
  error: string | null;
  body: string;
  isJson: boolean;
  paths: { path: string; preview: string; kind: 'text' | 'number' | 'boolean' | 'null' | 'list' | 'object' }[];
  vars: Record<string, string>;
  missing: string[];
}
/** Prévia do Tratar dados / Manipulador (`POST /flows/transform-preview`): roda as operações em valores de exemplo, sem gravar. */
export const useTransformPreview = () => useMutation({ mutationFn: (b: { assignments: unknown[]; vars?: Record<string, string> }) => api<{ vars: Record<string, string>; problems: string[] }>('/flows/transform-preview', { method: 'POST', body: JSON.stringify(b) }) });
export const useTestHttp = () => useMutation({ mutationFn: (b: { data: Record<string, unknown>; vars?: Record<string, string> }) => api<HttpTestResult>('/flows/test-http', { method: 'POST', body: JSON.stringify(b) }) });
export const useCreateFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: Omit<Flow, 'id' | 'updatedAt'>) => api<Flow>('/flows', { method: 'POST', body: JSON.stringify(b) }), onSuccess: invFlows(qc) }); };
export const useUpdateFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, ...b }: Partial<Flow> & { id: string }) => api<Flow & { stoppedRuns?: number }>(`/flows/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: invFlows(qc) }); };
/** Fluxos com "Conectar com outro fluxo" apontando para este — aviso antes de excluir. */
export const fetchFlowReferences = (id: string) => api<{ id: string; name: string }[]>(`/flows/${id}/references`);
/** Exclui vários de uma vez — tudo ou nada. */
export const useDeleteFlows = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (ids: string[]) => api<{ deleted: number }>('/flows/delete', { method: 'POST', body: JSON.stringify({ ids }) }), onSuccess: invFlows(qc) }); };
export const useDeleteFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api(`/flows/${id}`, { method: 'DELETE' }), onSuccess: invFlows(qc) }); };
/** Cópia dentro do mesmo cliente — mantém etiquetas, atendentes e anexos. */
export const useDuplicateFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api<Flow>(`/flows/${id}/duplicate`, { method: 'POST' }), onSuccess: invFlows(qc) }); };
/** Arquivo para levar o fluxo a OUTRO cliente; `warnings` diz o que não viajou. */
export const useExportFlow = () => useMutation({ mutationFn: (id: string) => api<{ portable: PortableFlow; warnings: string[] }>(`/flows/${id}/export`) });
/** Lote: cada item é exatamente o arquivo individual (`PortableFlowBundle`, shared/portable.ts). */
export const useExportFlows = () => useMutation({ mutationFn: (ids: string[]) => api<{ bundle: PortableFlowBundle; warnings: string[] }>('/flows/export', { method: 'POST', body: JSON.stringify({ ids }) }) });
export const useDuplicateFlows = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (ids: string[]) => api<{ flows: Flow[] }>('/flows/duplicate', { method: 'POST', body: JSON.stringify({ ids }) }), onSuccess: invFlows(qc) }); };
/** Ativa/desativa vários. Ativar valida cada desenho: os inválidos voltam em `failed` com o motivo e ficam como estavam. */
export const useSetFlowsActive = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: { ids: string[]; isActive: boolean }) => api<{ updated: number; failed: { id: string; name: string; reason: string }[]; stoppedRuns?: number }>('/flows/active', { method: 'POST', body: JSON.stringify(b) }), onSuccess: invFlows(qc) }); };
/** Aceita o arquivo individual ou o lote — quem decide é a API. */
export const useImportFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (portable: unknown) => api<{ flows: Flow[]; warnings: string[] }>('/flows/import', { method: 'POST', body: JSON.stringify({ portable }) }), onSuccess: invFlows(qc) }); };
export const useStartFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ flowId, conversationId, resumeBot }: { flowId: string; conversationId: string; resumeBot?: boolean }) => api(`/flows/${flowId}/start`, { method: 'POST', body: JSON.stringify({ conversationId, ...(resumeBot && { resumeBot }) }) }), onSuccess: (_, v) => { qc.refetchQueries({ queryKey: ['active-run', v.conversationId] }); invConv(qc, v.conversationId); qc.invalidateQueries({ queryKey: ['cold-quota'] }); } }); };
export const useStopFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (conversationId: string) => api(`/conversations/${conversationId}/flow/stop`, { method: 'POST' }), onSuccess: (_, id) => { qc.refetchQueries({ queryKey: ['active-run', id] }); invConv(qc, id); } }); };
/** Robô pausado agora? Pausa vencida conta como retomada mesmo antes do aviso do servidor chegar. */
export const botPaused = (c: { botPausedAt?: string | null; botPausedUntil?: string | null }, now = Date.now()) =>
  !!c.botPausedAt && (!c.botPausedUntil || new Date(c.botPausedUntil).getTime() > now);
/** `minutes` nulo = até retomar manualmente. */
export const usePauseBot = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ conversationId, minutes }: { conversationId: string; minutes: number | null }) => api(`/conversations/${conversationId}/bot/pause`, { method: 'POST', body: JSON.stringify({ minutes }) }), onSuccess: (_, v) => { qc.refetchQueries({ queryKey: ['active-run', v.conversationId] }); invConv(qc, v.conversationId); qc.invalidateQueries({ queryKey: ['conversation-events', v.conversationId] }); } }); };
export const useResumeBot = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (conversationId: string) => api(`/conversations/${conversationId}/bot/resume`, { method: 'POST' }), onSuccess: (_, id) => { qc.refetchQueries({ queryKey: ['active-run', id] }); invConv(qc, id); qc.invalidateQueries({ queryKey: ['conversation-events', id] }); } }); };
/** Cancelar: encerra o fluxo (pausado ou não) e libera a automação da conversa. */
export const useCancelFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (conversationId: string) => api<{ stopped: boolean }>(`/conversations/${conversationId}/flow/cancel`, { method: 'POST' }), onSuccess: (_, id) => { qc.refetchQueries({ queryKey: ['active-run', id] }); invConv(qc, id); qc.invalidateQueries({ queryKey: ['conversation-events', id] }); } }); };
export const useActiveRun = (conversationId: string | null) => useQuery({ queryKey: ['active-run', conversationId], enabled: !!conversationId, queryFn: () => api<ActiveRun | null>(`/conversations/${conversationId}/flow`), refetchInterval: 60_000 });
/** "Deixar a IA vender" (docs/ia-vendedora.md): tem agente vendedor ligado? */
export const useAiSeller = (enabled: boolean) => useQuery({ queryKey: ['ai-seller'], enabled, staleTime: 5 * 60_000, retry: false, queryFn: () => api<AiSellerStatus>('/ai-seller') });
export interface AiSellerStatus { available: boolean; agentName: string | null; inactive: boolean; /** fluxo próprio do botão (docs/ia-vendedora.md#fluxo-próprio) */ flowId: string | null; flowName: string | null }
export const useSaveAiSellerFlow = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (flowId: string | null) => api<AiSellerStatus>('/ai-seller/settings', { method: 'PUT', body: JSON.stringify({ flowId }) }), onSuccess: (d) => qc.setQueryData(['ai-seller'], d) }); };
export const useStartAiSeller = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (conversationId: string) => api<{ ok: boolean; agentName: string }>('/ai-seller/start', { method: 'POST', body: JSON.stringify({ conversationId }) }), onSuccess: (_, id) => { qc.refetchQueries({ queryKey: ['active-run', id] }); invConv(qc, id); } }); };
/** O plano inclui a funcionalidade? (usa /billing/usage já em cache) */
export const useHasFeature = (feature: string) => { const u = useUsage(); return { has: !!u.data?.limits?.features?.includes(feature as PlanFeature), loading: u.isLoading }; };

// ---- Clientes (dono) ----
/** Dados cadastrais do cliente (tela Clientes, só o dono). Documento, telefone e CEP só com dígitos. */
export interface TenantProfile { legalName: string | null; document: string | null; contactName: string | null; billingEmail: string | null; phone: string | null; zipCode: string | null; street: string | null; addressNumber: string | null; complement: string | null; district: string | null; city: string | null; state: string | null; notes: string | null }
export interface TenantRow extends TenantProfile { id: string; name: string; slug: string; isActive: boolean; createdAt: string; /** docs/empresas.md#cobrança */ billingType: 'INDIVIDUAL' | 'CONSOLIDATED_GROUP'; subscription: { status: string; units: number; currentPeriodEnd: string; /** cobrança de ativação em aberto: não envia até pagar */ awaitingActivation?: boolean; /** contratado; null/zero = segue o do plano */ priceMonth: string | null; /** null = atribuída pelo dono; com gateway, o vencimento é dele */ gateway: 'stripe' | 'asaas' | null; plan: { id: string; name: string; priceMonth: string; isFree: boolean; billingCycle: BillingCycle; durationDays: number | null } } | null; /** personalização do plano (valor/limites negociados); vale só se `planId` = plano atual e antes de `expiresAt` */ planOverride: { planId: string; priceMonth: string | null; expiresAt: string | null } | null; /** VogoPartner que cuida do cliente (docs/37-vogopartners.md) */ partner?: { id: string; name: string } | null; users: { email: string; name: string }[]; companies: Pick<Company, 'id' | 'name' | 'billingType' | 'isActive' | 'subscription'>[]; _count: { numbers: number; users: number; conversations: number } }
/** `enabled` = false para quem não é dono (a rota é só de dono) */
export const useTenants = (enabled = true) => useQuery({ queryKey: ['tenants'], enabled, queryFn: () => api<TenantRow[]>('/tenants') });
/** Monitor do dono: presença no painel e saúde dos números de cada cliente. Ao vivo pelo socket (`tenant_presence`/`tenant_number`); o intervalo cobre o "visto há". */
export interface TenantLiveNumber { id: string; label: string; phone: string; color: string; provider: 'meta' | 'evolution'; status: 'connected' | 'pending_qr' | 'disconnected' | 'error'; isActive: boolean; receiveStalledAt: string | null; waRemovedAt: string | null; updatedAt: string }
export interface TenantLive { tenantId: string; onlineUsers: number; lastActivityAt: string | null; numbers: TenantLiveNumber[] }
export const useTenantsLive = (enabled = true) => useQuery({ queryKey: ['tenants-live'], enabled, queryFn: () => api<TenantLive[]>('/monitor/tenants'), refetchInterval: 60_000 });
export const useCreateTenant = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: { name: string; slug: string; planId: string; adminEmail: string; adminName: string; adminPassword?: string; templateId?: string | null }) => api<{ id: string }>('/tenants', { method: 'POST', body: JSON.stringify(b) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['tenants'] }) }); };
/** Desativar/reativar cliente de verdade (docs/desativar-cliente.md): sessões, números QR, fluxos, campanhas e, se pedido, a cobrança. */
export const useSetTenantActive = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, active, cancelBilling }: { id: string; active: boolean; cancelBilling?: boolean }) => api<{ ok: boolean; billing?: { canceled: boolean; error?: string } }>(`/tenants/${id}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST', body: JSON.stringify(active ? {} : { cancelBilling: !!cancelBilling }) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['tenants'] }); qc.invalidateQueries({ queryKey: ['finance'] }); } }); };
export const useUpdateTenant = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, ...b }: { id: string; name?: string; isActive?: boolean; planId?: string; subscriptionStatus?: string; /** AAAA-MM-DD */ currentPeriodEnd?: string; billingType?: 'INDIVIDUAL' | 'CONSOLIDATED_GROUP'; profile?: Partial<Record<keyof TenantProfile, string>> }) => api(`/tenants/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['tenants'] }); qc.invalidateQueries({ queryKey: ['finance'] }); } }); };
export const useImpersonate = () => useMutation({ mutationFn: (tenantId: string) => api<{ accessToken: string; tenant: { id: string; name: string } }>(`/tenants/${tenantId}/impersonate`, { method: 'POST' }) });

// ---- Relatórios: visão pronta ----
export interface ReportOverview {
  period: { from: string; to: string };
  kpis: { conversations: number; closed: number; waitingNow: number; inProgressNow: number; messagesIn: number; messagesOut: number; avgFirstResponseMin: number | null; /** valor típico (a média sobe com poucas esperas longas) */ medianFirstResponseMin?: number | null; firstResponseCount?: number; won: number; lost: number; revenue: number; winRate: number | null };
  series: Record<'byDay' | 'byAgent' | 'byOrigin' | 'byCampaign' | 'byTag' | 'byStatus', { label: string; value: number }[]>;
  /** vendas do período (tabela `sales`): total em R$, quantidade, ticket médio e por dia/atendente */
  sales: { total: number; count: number; avgTicket: number | null; byDay: { label: string; value: number }[]; byAgent: { label: string; value: number; count: number; avgTicket: number }[]; /** origem: Pix automático × orçamento pago por fora × no encerramento */ bySource: { source: 'asaas' | 'manual' | 'close'; value: number; count: number }[]; /** estornados no período (fora do faturado) */ refunds: { count: number; value: number } };
  /** "Não comprou" por tag do encerramento, no período */
  /** `tagId` null = motivo em texto (antes das tags) ou tag excluída */
  lostReasons: { label: string; value: number; closeReasonId: string | null; color: string | null; tagId: string | null }[];
}
/** Filtros globais da tela de Relatórios. `from`/`to` são instantes ISO (início do dia local; `to` exclusivo). */
export interface ReportOverviewFilters { from: string; to: string; tagIds?: string[]; agentId?: string; /** empresa do filtro da página (`all` = todas); ausente = seletor do menu */ companyId?: string }
export const useReportOverview = (f: ReportOverviewFilters) => {
  const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.tagIds?.length && { tagIds: f.tagIds.join(',') }), ...(f.agentId && { agentId: f.agentId }), ...(f.companyId && { companyId: f.companyId }) });
  return useQuery({ queryKey: ['report-overview', qs.toString()], queryFn: () => api<ReportOverview>(`/reports/overview?${qs}`), placeholderData: keepPreviousData, staleTime: 60_000, refetchOnWindowFocus: false });
};
