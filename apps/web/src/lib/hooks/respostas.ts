'use client';
/** Respostas rápidas e pastas. */
'use client';
import type { Agent } from './equipe';
import type { Folder, QuickReplyItem } from './core';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, getAccessToken, onAccessToken } from '../api';
import type { ConversationStatus, PlanLimits, FlowDefinition, FlowTrigger, Permission, ReplyField, ReplyFieldValues } from '@atendo/shared';
import { ALL_PERMISSIONS } from '@atendo/shared';

// ---- Respostas rápidas (admin) ----
const invQR = (qc: ReturnType<typeof useQueryClient>) => () => qc.invalidateQueries({ queryKey: ['quick-replies'] });
export const useCreateFolder = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: { name: string; companyId?: string | null }) => api('/quick-replies/folders', { method: 'POST', body: JSON.stringify(b) }), onSuccess: invQR(qc) }); };
export const useUpdateFolder = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, ...b }: { id: string; name?: string; position?: number; companyId?: string | null }) => api(`/quick-replies/folders/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: invQR(qc) }); };
export const useDeleteFolder = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api(`/quick-replies/folders/${id}`, { method: 'DELETE' }), onSuccess: invQR(qc) }); };
export const useCreateReply = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: { folderId: string; title: string; body: string; mediaKey?: string | null; mediaType?: string | null; mediaName?: string | null; mediaMime?: string | null; fields?: ReplyField[] | null; askMedia?: boolean }) => api('/quick-replies', { method: 'POST', body: JSON.stringify(b) }), onSuccess: invQR(qc) }); };
export const useUpdateReply = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, ...b }: { id: string; title?: string; body?: string; mediaKey?: string | null; mediaType?: string | null; mediaName?: string | null; mediaMime?: string | null; fields?: ReplyField[] | null; askMedia?: boolean }) => api(`/quick-replies/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: invQR(qc) }); };
/** Mesmo formato e comportamento da exportação de fluxos (ver `quick-replies/portable.ts` na API). */
export interface PortableQuickReply { atendo: 'quick-reply'; version: number; folder: string; title: string; body: string }
export interface PortableQuickReplyBundle { atendo: 'quick-reply-bundle'; version: number; items: PortableQuickReply[] }
export const useExportReply = () => useMutation({ mutationFn: (id: string) => api<{ portable: PortableQuickReply; warnings: string[] }>(`/quick-replies/${id}/export`) });
export const useExportReplies = () => useMutation({ mutationFn: (ids: string[]) => api<{ bundle: PortableQuickReplyBundle; warnings: string[] }>('/quick-replies/export', { method: 'POST', body: JSON.stringify({ ids }) }) });
export const useDuplicateReplies = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (ids: string[]) => api<{ replies: QuickReplyItem[] }>('/quick-replies/duplicate', { method: 'POST', body: JSON.stringify({ ids }) }), onSuccess: invQR(qc) }); };
export const useImportReplies = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (portable: unknown) => api<{ replies: QuickReplyItem[]; warnings: string[] }>('/quick-replies/import', { method: 'POST', body: JSON.stringify({ portable }) }), onSuccess: invQR(qc) }); };
/** Envio anterior de um modelo com campos (docs/respostas-rapidas.md#envios-anteriores). */
export interface ReplyUse {
  id: string; createdAt: string; values: ReplyFieldValues; text: string; userName: string | null;
  about: { id: string; name: string | null; phone: string } | null;
  mediaKey: string | null; mediaUrl: string | null; mediaType: string | null; mediaName: string | null; mediaMime: string | null;
}
export const useReplyUses = (replyId: string | null, q: string) =>
  useQuery({ queryKey: ['quick-reply-uses', replyId, q], enabled: !!replyId, queryFn: () => api<ReplyUse[]>(`/quick-replies/${replyId}/uses${q ? `?q=${encodeURIComponent(q)}` : ''}`) });
export const useRecordReplyUse = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ replyId, ...b }: { replyId: string; conversationId?: string; aboutContactId?: string; values: ReplyFieldValues; text: string; mediaKey?: string; mediaType?: string; mediaName?: string; mediaMime?: string }) =>
      api<{ id: string }>(`/quick-replies/${replyId}/uses`, { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: (_, v) => qc.invalidateQueries({ queryKey: ['quick-reply-uses', v.replyId] }),
  });
};
export const useDeleteReply = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api(`/quick-replies/${id}`, { method: 'DELETE' }), onSuccess: invQR(qc) }); };

/**
 * Reordenação por arraste. A tela passa a árvore já reordenada: ela vai direto para o cache
 * (a lista não "pula de volta" enquanto a API responde) e só os itens vão para a API.
 * Se a API recusar, o cache é recarregado do servidor.
 */
type ReorderItem = { id: string; position: number; folderId?: string };
const useReorder = (path: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ items }: { tree: Folder[]; items: ReorderItem[] }) => api(path, { method: 'PATCH', body: JSON.stringify({ items }) }),
    onMutate: async ({ tree }) => {
      await qc.cancelQueries({ queryKey: ['quick-replies'] });
      qc.setQueryData<Folder[]>(['quick-replies'], tree);
    },
    onError: invQR(qc),
  });
};
export const useReorderFolders = () => useReorder('/quick-replies/folders/reorder');
export const useReorderReplies = () => useReorder('/quick-replies/reorder');

/** Usuário logado (papel, tenant, permissões) — para esconder o que ele não pode fazer. */
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<{ id: string; /** login principal (docs/multiempresa.md); igual a `id` fora de vínculo */ personId: string; tenantId: string | null; role: Agent['role'] | 'partner'; email: string; name: string; impersonatorId?: string; /** VogoPartner (docs/37-vogopartners.md): no portal e dentro de um cliente dele */ partnerId?: string; systemOwner?: boolean; permissions?: Permission[]; /** números em que a tela de conversas abre filtrada (docs/18-perfis-de-acesso.md#número-padrão); vazio = todos */ defaultNumberIds?: string[] }>('/auth/me'), staleTime: Infinity });

/**
 * O usuário pode fazer isto? Esconder na tela é conveniência — quem autoriza de verdade é a
 * API, que checa de novo a cada requisição.
 */
export const useCan = (permission: Permission) => usePermissions().includes(permission);

/**
 * Tudo que o usuário pode. O dono do sistema recebe o catálogo inteiro — mesma regra do
 * servidor (`permissionsOf`), para a tela não divergir de quem autoriza.
 */
export const usePermissions = (): Permission[] => {
  const me = useMe();
  if (!me.data) return [];
  if (me.data.role === 'super_admin') return [...ALL_PERMISSIONS];
  return me.data.permissions ?? [];
};
