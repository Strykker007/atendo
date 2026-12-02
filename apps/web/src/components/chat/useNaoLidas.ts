import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Conversation, Message, useMessages } from '@/lib/hooks';

/** quantas páginas antigas buscar, no máximo, para achar a primeira não lida (50 cada) */
const MAX_PAGINAS = 6;

/** Conta como "não lida" o que o servidor conta em `unreadCount`: mensagem recebida do contato. */
const recebida = (m: Message) => m.direction === 'in' && !m.internal && m.type !== 'system';

/**
 * Onde começam as não lidas ao abrir a conversa, como no WhatsApp (docs/08-frontend.md#abrir-onde-começam-as-não-lidas).
 *
 * O `unreadCount` é lido **na renderização em que a conversa abre**, antes do efeito que a marca
 * como lida (que zera o número na lista na hora). Depois disso o valor fica congelado até trocar
 * de conversa, e a faixa "N mensagens não lidas" também.
 *
 * Se as não lidas passam da primeira página, busca as anteriores até achar a primeira (até
 * `MAX_PAGINAS`). Além disso, a faixa vai na mais antiga carregada.
 */
export function useNaoLidas({ conversationId, conv, mensagens, messages }: {
  conversationId: string | null;
  conv: Conversation | undefined;
  mensagens: Message[];
  messages: ReturnType<typeof useMessages>;
}) {
  const qc = useQueryClient();
  const aberta = useRef<string | null>(null);
  const qtd = useRef(0);
  const abertaEm = useRef('');
  const paginas = useRef(0);
  if (aberta.current !== conversationId) {
    aberta.current = conversationId;
    paginas.current = 0;
    abertaEm.current = new Date().toISOString();
    // a lista é a fonte mais rápida (e é ela que o "marcar como lida" zera logo em seguida)
    let n: number | undefined;
    for (const [, lista] of qc.getQueriesData<Conversation[]>({ queryKey: ['conversations'] })) {
      const c = Array.isArray(lista) ? lista.find((x) => x.id === conversationId) : undefined;
      if (c) { n = c.unreadCount; break; }
    }
    // aberta pelo Kanban: o número está nos cartões
    if (n === undefined) {
      for (const [, quadro] of qc.getQueriesData<{ cards?: { id: string; unreadCount: number }[] }>({ queryKey: ['kanban'] })) {
        const c = quadro?.cards?.find((x) => x.id === conversationId);
        if (c) { n = c.unreadCount; break; }
      }
    }
    qtd.current = n ?? conv?.unreadCount ?? 0;
  }

  const recebidasCarregadas = useMemo(() => mensagens.filter(recebida), [mensagens]);
  const faltaCarregar = qtd.current > 0 && recebidasCarregadas.length < qtd.current && !!messages.hasNextPage && paginas.current < MAX_PAGINAS;

  useEffect(() => {
    if (!faltaCarregar || messages.isFetchingNextPage || messages.isLoading) return;
    paginas.current++;
    void messages.fetchNextPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage à página carregada
  }, [faltaCarregar, messages.isFetchingNextPage, messages.isLoading]);

  const primeira = useMemo(() => {
    if (!qtd.current || !recebidasCarregadas.length) return null;
    return recebidasCarregadas[Math.max(0, recebidasCarregadas.length - qtd.current)] ?? null;
  }, [recebidasCarregadas]);

  return {
    /** quantas estavam não lidas ao abrir (congelado até trocar de conversa) */
    qtd: qtd.current,
    /** id da primeira não lida: a faixa entra antes dela */
    primeiraId: primeira?.id ?? null,
    /** ainda buscando páginas para achar a primeira não lida: não posicionar a tela */
    carregando: messages.isLoading || faltaCarregar || messages.isFetchingNextPage && paginas.current > 0 && recebidasCarregadas.length < qtd.current,
    /** menção pendente vale a partir daqui: não lidas ao abrir ou chegadas depois */
    desde: primeira?.createdAt ?? abertaEm.current,
  };
}
