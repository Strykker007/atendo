import { useEffect, useMemo, useState, type MutableRefObject, type RefObject } from 'react';
import type { Message } from '@/lib/hooks';
import { irParaMensagem } from './message-utils';

/**
 * Estado dos botões "ir ao fim" e "@" do chat (`ChatJumpButtons`, docs/08-frontend.md#botões-de-ir-ao-fim-e-de-menção).
 * O ChatPane continua dono da rolagem (`noFim`, `suaveAte`); aqui só se lê e escreve neles.
 */
export function useChatJumps({ conversationId, mensagens, desde, rolagemRef, noFim, suaveAte }: {
  conversationId: string | null;
  mensagens: Message[];
  /** menção conta a partir daqui: não lidas ao abrir ou chegadas depois (`useNaoLidas`) */
  desde: string;
  rolagemRef: RefObject<HTMLDivElement | null>;
  noFim: MutableRefObject<boolean>;
  suaveAte: MutableRefObject<number>;
}) {
  const [longeDoFim, setLongeDoFim] = useState(false);
  /** recebidas enquanto a pessoa estava lá em cima: número no botão de ir ao fim */
  const [novas, setNovas] = useState(0);
  const [vistas, setVistas] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { setLongeDoFim(false); setNovas(0); setVistas(new Set()); }, [conversationId]);
  const mencoes = useMemo(() => mensagens.filter((m) => m.mentionsMe && m.createdAt >= desde && !vistas.has(m.id)), [mensagens, desde, vistas]);

  /** chamado a cada rolagem, com o resultado do "perto do fim" que o ChatPane já calculou */
  function aoRolar(el: HTMLDivElement, pertoDoFim: boolean) {
    if (longeDoFim === pertoDoFim) setLongeDoFim(!pertoDoFim);
    if (pertoDoFim && novas) setNovas(0);
    if (!mencoes.length) return;
    // menção que passou pela tela conta como vista: some do botão "@"
    const caixa = el.getBoundingClientRect();
    const passaram = mencoes.filter((m) => {
      const r = document.getElementById(`msg-${m.id}`)?.getBoundingClientRect();
      return !!r && r.bottom > caixa.top && r.top < caixa.bottom;
    });
    if (passaram.length) setVistas((s) => new Set([...s, ...passaram.map((m) => m.id)]));
  }

  /** chegou mensagem com a pessoa lá em cima */
  function chegouLonge(m: Message | undefined) {
    if (m?.direction === 'in') setNovas((n) => n + 1);
  }

  function irParaFim() {
    const el = rolagemRef.current;
    if (!el) return;
    noFim.current = true;
    suaveAte.current = performance.now() + 500;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setNovas(0);
    setLongeDoFim(false);
  }

  function irParaMencao() {
    const m = mencoes[0];
    if (!m) return;
    setVistas((s) => new Set([...s, m.id]));
    noFim.current = false;
    irParaMensagem(m.id);
  }

  return { longeDoFim, setLongeDoFim, novas, mencoes: mencoes.length, aoRolar, chegouLonge, irParaFim, irParaMencao };
}
