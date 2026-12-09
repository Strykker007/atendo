'use client';
import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, ScrollText } from 'lucide-react';
import { useAiTranscribeStatus, useAiTranscribe, upsertMessageInCache, type Message } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { AudioMessage, type AudioControl } from './AudioMessage';

type Tempos = ([number, number] | null)[];

/** Índice da palavra que está tocando: a última que já começou (no silêncio entre duas, fica a anterior). */
function palavraEm(tempos: Tempos, t: number) {
  if (t <= 0) return -1;
  let atual = -1;
  for (let i = 0; i < tempos.length; i++) {
    const x = tempos[i];
    if (!x) continue;
    if (x[0] > t + 0.05) break;
    atual = i;
  }
  return atual;
}

/**
 * Áudio + transcrição juntos: enquanto o áudio toca, a palavra daquele momento fica em destaque
 * (e as que ainda vão tocar, mais apagadas). Clicar numa palavra toca o áudio dali.
 */
export function AudioWithTranscript({ m }: { m: Message }) {
  const mine = m.direction === 'out';
  const tempos = m.transcript && m.transcriptWords?.length ? m.transcriptWords : null;
  const [ativa, setAtiva] = useState(-1);
  const controle = useRef<AudioControl | null>(null);
  const onTime = useCallback((t: number) => { if (tempos) setAtiva(palavraEm(tempos, t)); }, [tempos]);
  return (
    <>
      <AudioMessage src={m.mediaUrl!} mine={mine} onTime={tempos ? onTime : undefined} controlRef={controle} />
      <AudioTranscript m={m} ativa={ativa} mine={mine} tocarEm={(t) => controle.current?.tocarEm(t)} />
    </>
  );
}

/** Texto com cada palavra clicável; a `ativa` em destaque sem mudar a largura (a linha não pula). */
function TextoComTempo({ texto, tempos, ativa, mine, tocarEm }: { texto: string; tempos: Tempos; ativa: number; mine: boolean; tocarEm: (t: number) => void }) {
  let i = -1;
  return (
    <p className="text-[12px] leading-snug whitespace-pre-wrap break-words">
      {texto.split(/(\s+)/).map((pedaco, k) => {
        if (!pedaco || /^\s+$/.test(pedaco)) return pedaco;
        i++;
        const tempo = tempos[i];
        const n = i;
        return (
          <span
            key={k}
            onClick={tempo ? () => tocarEm(tempo[0]) : undefined}
            className={cn(
              'rounded-sm transition-colors',
              tempo && 'cursor-pointer',
              n === ativa && ['[-webkit-text-stroke:0.45px_currentColor]', mine ? 'bg-white/25' : 'bg-accent/15'],
              ativa >= 0 && n > ativa && 'opacity-60',
            )}
          >
            {pedaco}
          </span>
        );
      })}
    </p>
  );
}

/**
 * "Transcrever" embaixo do áudio, como no WhatsApp (docs/transcricao-de-audio.md). Só a pedido:
 * cada clique novo custa. O texto fica gravado na mensagem — depois de transcrito, qualquer
 * atendente vê sem pagar de novo.
 */
export function AudioTranscript({ m, ativa = -1, mine = false, tocarEm }: { m: Message; ativa?: number; mine?: boolean; tocarEm?: (t: number) => void }) {
  const transcricao = useAiTranscribeStatus();
  const transcribe = useAiTranscribe();
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  if (m.deletedAt || !m.mediaUrl) return null;

  if (m.transcript != null) {
    return (
      <div className="mt-0.5 mb-1 max-w-[280px]">
        <button type="button" onClick={() => setAberto((v) => !v)} className="inline-flex items-center gap-1 text-[10.5px] font-semibold opacity-70 hover:opacity-100">
          <ScrollText size={11} /> Transcrição {aberto ? '▴' : '▾'}
        </button>
        {aberto && (m.transcript && m.transcriptWords?.length && tocarEm
          ? <TextoComTempo texto={m.transcript} tempos={m.transcriptWords} ativa={ativa} mine={mine} tocarEm={tocarEm} />
          : <p className={cn('text-[12px] leading-snug whitespace-pre-wrap break-words', !m.transcript && 'italic opacity-70')}>{m.transcript || 'Nenhuma fala reconhecida neste áudio.'}</p>)}
      </div>
    );
  }

  if (!transcricao.enabled) return null;
  return (
    <div className="mb-1 flex items-center gap-2">
      <button
        type="button"
        disabled={transcribe.isPending}
        onClick={() => {
          setErro(null);
          transcribe.mutate(
            { conversationId: m.conversationId, messageId: m.id },
            {
              onSuccess: (r) => upsertMessageInCache(qc, { ...m, transcript: r.transcript, transcriptWords: r.transcriptWords }),
              onError: (e) => setErro(e instanceof Error ? e.message : 'Não foi possível transcrever.'),
            },
          );
        }}
        className="inline-flex items-center gap-1 text-[11px] font-semibold opacity-75 hover:opacity-100 disabled:opacity-50"
      >
        {transcribe.isPending ? <Loader2 size={11} className="animate-spin" /> : <ScrollText size={11} />}
        {transcribe.isPending ? 'Transcrevendo…' : 'Transcrever'}
      </button>
      {erro && <span className="text-[10.5px] text-danger">{erro}</span>}
    </div>
  );
}
