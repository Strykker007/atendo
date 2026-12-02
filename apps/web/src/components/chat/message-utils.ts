import type { Message } from '@/lib/hooks';
import { messagePreview } from '@atendo/shared';
import { toast } from '@/components/ui/Toast';

/** Utilitários de mensagem do chat (sem componente): ficam abaixo dos componentes, sem ciclo. */
/**
 * Assinatura do atendente (`*Nome:*` na 1ª linha, formato do WhatsApp): no painel mostra só
 * "Nome:" em negrito, sem os asteriscos.
 */
export const ASSINATURA = /^\*([^*\n]{1,80}?):?\*\n/;

export function resumoDaMensagem(m: Message): string {
  return messagePreview(m);
}

export const DESTAQUE_CITADA = ['bg-accent/15'];

/** Rola até a mensagem citada e pisca. Fora da página carregada, avisa em vez de falhar calado. */
export function irParaMensagem(id: string, motivo: 'citada' | 'origem' = 'citada') {
  const el = document.getElementById(`msg-${id}`);
  if (!el) { toast.ok(motivo === 'origem' ? 'A mensagem de origem está mais acima no histórico — role para carregar.' : 'A mensagem citada está mais acima no histórico — role para carregar.'); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add(...DESTAQUE_CITADA);
  // vindo do ticket, o destaque dura mais: a pessoa precisa achar o ponto na tela
  setTimeout(() => el.classList.remove(...DESTAQUE_CITADA), motivo === 'origem' ? 3000 : 1200);
}
