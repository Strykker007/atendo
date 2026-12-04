'use client';
/** Grupos restritos (opt-in estrito) — docs/grupos.md. */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { GroupMember } from '@atendo/shared';
import { api } from '../api';

export interface WhatsAppGroup {
  id: string;
  numberId: string;
  jid: string;
  name: string;
  size: number;
  /** marcado pelo admin: pode receber transmissão */
  authorized: boolean;
  authorizedAt: string | null;
  /** marcado pelo admin: as mensagens do grupo aparecem nas conversas, como chat livre (recurso `groups_inbox`) */
  inbox: boolean;
  updatedAt: string;
}

export const useGroups = (numberId?: string, enabled = true) =>
  useQuery({ queryKey: ['groups', numberId ?? ''], enabled, queryFn: () => api<WhatsAppGroup[]>(`/groups${numberId ? `?numberId=${numberId}` : ''}`) });

/** Busca os grupos do número no WhatsApp (grupo novo entra desmarcado). */
export const useSyncGroups = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (numberId: string) => api<WhatsAppGroup[]>('/groups/sync', { method: 'POST', body: JSON.stringify({ numberId }) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['groups'] }) });
};

export const useAuthorizeGroup = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, authorized }: { id: string; authorized: boolean }) => api<WhatsAppGroup>(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify({ authorized }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups'] }),
  });
};

/** "Mostrar nas conversas" (docs/grupos.md#grupos-nas-conversas) — recurso de plano `groups_inbox`. */
export const useInboxGroup = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, inbox }: { id: string; inbox: boolean }) => api<WhatsAppGroup>(`/groups/${id}/inbox`, { method: 'PATCH', body: JSON.stringify({ inbox }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups'] }),
  });
};

/**
 * Quem está no grupo da conversa, para o @ do campo e para mostrar "@Nome" no lugar do número nas
 * menções (docs/grupos.md#mencionar-pelo-painel). Conversa que não é de grupo devolve [].
 */
export const useGroupMembers = (conversationId: string | null | undefined, enabled = true) =>
  useQuery({
    queryKey: ['group-members', conversationId],
    enabled: !!conversationId && enabled,
    staleTime: 5 * 60_000,
    queryFn: () => api<GroupMember[]>(`/conversations/${conversationId}/group-members`),
  });
