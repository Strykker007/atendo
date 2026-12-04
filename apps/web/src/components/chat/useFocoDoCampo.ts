import { useEffect, useRef, type RefObject } from 'react';
import { type Message } from '@/lib/hooks';

const toque = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/** Foco no campo com o cursor no fim do que já estava escrito, não no começo. */
function focar(el: HTMLTextAreaElement | null) {
  if (!el || el.disabled) return;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

/**
 * Onde fica o teclado no chat (docs/08-frontend.md#responder-mensagem-citação): ao abrir a
 * conversa, ao alternar nota ⇄ mensagem, quando a prévia de anexo fecha e depois de cada ação que
 * leva a digitar (`focarCampo`). Em tela de toque só foca o que é para escrever (responder): nos
 * outros casos o teclado abriria por cima da conversa.
 */
export function useFocoDoCampo(p: {
  conversationId?: string | null;
  carregou: boolean;
  modoNota: boolean;
  setModoNota: (v: boolean) => void;
  campoRef: RefObject<HTMLTextAreaElement | null>;
  notaRef: RefObject<HTMLTextAreaElement | null>;
  setRespondendo: (m: Message | null) => void;
  attachment: unknown;
  previa: File[] | null;
}) {
  const { conversationId, carregou, modoNota, campoRef, notaRef, attachment, previa } = p;

  // alternar nota ⇄ mensagem: o campo do modo novo monta neste render, por isso o rAF.
  // Só na troca, não ao abrir a conversa
  const notaAntes = useRef(modoNota);
  useEffect(() => {
    if (notaAntes.current === modoNota) return;
    notaAntes.current = modoNota;
    requestAnimationFrame(() => focar(modoNota ? notaRef.current : campoRef.current));
  }, [modoNota, campoRef, notaRef]);

  // abriu a conversa (lista, Kanban, aviso): uma vez por conversa, quando ela carrega. O campo pode
  // nem existir (atendimento de outra pessoa, número desconectado) e aí nada acontece
  const focouEm = useRef<string | null>(null);
  useEffect(() => {
    if (!conversationId || !carregou || focouEm.current === conversationId) return;
    focouEm.current = conversationId;
    if (toque()) return;
    requestAnimationFrame(() => focar((modoNota ? notaRef.current : campoRef.current) ?? notaRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, carregou]);

  // anexo entrou no campo (documento, resposta rápida com mídia) ou a prévia fechou (enviou/cancelou):
  // legenda ou próxima mensagem sem precisar clicar
  useEffect(() => { if (attachment) requestAnimationFrame(() => campoRef.current?.focus()); }, [attachment, campoRef]);
  const tinhaPrevia = useRef(false);
  useEffect(() => {
    if (previa) { tinhaPrevia.current = true; return; }
    if (tinhaPrevia.current) { tinhaPrevia.current = false; requestAnimationFrame(() => campoRef.current?.focus()); }
  }, [previa, campoRef]);

  /**
   * Depois de uma ação (enviar pelo botão, resposta rápida, figurinha, orçamento, assumir): a
   * próxima coisa é digitar, sem caçar o campo com o mouse. `toque`: foca também em tela de toque.
   */
  function focarCampo(opts: { toque?: boolean; nota?: boolean } = {}) {
    if (!opts.toque && toque()) return;
    requestAnimationFrame(() => focar(opts.nota ? notaRef.current : campoRef.current));
  }
  /** Responder (botão ou arrastar a bolha): sai da nota interna e já deixa o campo pronto. */
  function responderA(m: Message) {
    p.setRespondendo(m);
    if (modoNota) p.setModoNota(false); // a troca de modo já foca o campo da mensagem
    else focarCampo({ toque: true });
  }
  return { focarCampo, responderA };
}
