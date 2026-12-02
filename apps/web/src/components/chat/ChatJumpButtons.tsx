'use client';
import { AtSign, ChevronDown } from 'lucide-react';

/**
 * Botões flutuantes do chat, como no WhatsApp (docs/08-frontend.md#botões-de-ir-ao-fim-e-de-menção):
 * - "@": há menção ao número que a pessoa ainda não viu; cada clique leva à próxima;
 * - seta: a pessoa subiu para ler o passado; leva ao fim. O número é quanta mensagem chegou
 *   enquanto ela estava lá em cima.
 *
 * Fica numa faixa `sticky bottom-0` de altura zero no fim da área rolável (mesmo truque do selo
 * do dia no topo): acompanha a tela sem empurrar as mensagens nem precisar de um contêiner novo.
 */
export function ChatJumpButtons({ longeDoFim, novas, mencoes, onFim, onMencao }: {
  longeDoFim: boolean;
  novas: number;
  mencoes: number;
  onFim: () => void;
  onMencao: () => void;
}) {
  if (!longeDoFim && !mencoes) return null;
  const botao = 'pointer-events-auto relative grid place-items-center w-10 h-10 rounded-full bg-panel border border-line shadow-md text-muted hover:text-ink transition-colors';
  const selo = 'absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[10.5px] font-semibold grid place-items-center';
  return (
    <div className="sticky bottom-0 z-10 h-0 flex justify-end items-end pointer-events-none">
      <div className="flex flex-col items-center gap-2 mb-1">
        {mencoes > 0 && (
          <button type="button" className={botao} onClick={onMencao} title="Ir para a menção a este número" aria-label="Ir para a menção">
            <AtSign size={18} />
            {mencoes > 1 && <span className={selo}>{mencoes}</span>}
          </button>
        )}
        {longeDoFim && (
          <button type="button" className={botao} onClick={onFim} title="Ir para o fim da conversa" aria-label="Ir para o fim da conversa">
            <ChevronDown size={20} />
            {novas > 0 && <span className={selo}>{novas > 99 ? '99+' : novas}</span>}
          </button>
        )}
      </div>
    </div>
  );
}
