import { useEffect, useRef } from 'react';
import { toast } from '@/components/ui/Toast';
import { useUI } from '@/lib/store';
import { useMessages, type Message } from '@/lib/hooks';
import { irParaMensagem } from './message-utils';

/**
 * "Ver na conversa" do ticket: carrega páginas antigas até achar a mensagem e rola até ela.
 * Extraído do ChatPane (docs/plano-arquitetura.md, Fase 2).
 */
export function useJumpToMessage({ conversationId, mensagens, messages }: { conversationId: string | null; mensagens: Message[]; messages: ReturnType<typeof useMessages> }) {
  // "Ver na conversa" do ticket: carrega páginas antigas até achar a mensagem e rola até ela
  const jumpTo = useUI((s) => s.jumpTo);
  const clearJump = useUI((s) => s.clearJump);
  const paginasDoPulo = useRef(0);
  useEffect(() => {
    if (!jumpTo || !conversationId || jumpTo.conversationId !== conversationId || messages.isLoading) return;
    if (mensagens.some((m) => m.id === jumpTo.messageId)) {
      paginasDoPulo.current = 0;
      clearJump();
      // depois do "rola para o fim" da primeira carga
      setTimeout(() => irParaMensagem(jumpTo.messageId, 'origem'), 350);
      return;
    }
    if (messages.hasNextPage && paginasDoPulo.current < 30) {
      if (!messages.isFetchingNextPage) { paginasDoPulo.current++; void messages.fetchNextPage(); }
      return;
    }
    paginasDoPulo.current = 0;
    clearJump();
    toast.ok('A mensagem de origem não está mais na conversa — o retrato dela fica no ticket.');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage à página carregada, não à identidade do hook
  }, [jumpTo, conversationId, mensagens, messages.isLoading, messages.hasNextPage, messages.isFetchingNextPage]);
}
