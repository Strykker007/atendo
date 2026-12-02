'use client';
import { Video, ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { Ticket as TicketIcon } from 'lucide-react';
import { TICKET_STATUS_LABEL } from '@atendo/shared';
import { type ConversationTicket } from '@/lib/hooks';
import { Phone, PhoneMissed, Smartphone, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOutcomeLabels, type ConversationEvent } from '@/lib/hooks';
import { type Message } from '@/lib/hooks';

/** Uma linha do que foi citado: texto curto, ou o rótulo da mídia. */
/** Três pontinhos em onda, no lugar onde a próxima mensagem do contato vai aparecer. */
export function TypingBubble({ recording }: { recording: boolean }) {
  return (
    <div className="flex animate-fade-in" aria-label={recording ? 'Contato gravando áudio' : 'Contato digitando'}>
      <div className="bub-in bg-chat-in text-chat-in-ink rounded-2xl rounded-bl-md px-3.5 py-2.5 flex items-center gap-1">
        {recording && <span className="text-[11px] text-muted mr-1">🎙️</span>}
        {[0, 1, 2].map((i) => <span key={i} className="typing-dot w-1.5 h-1.5 rounded-full bg-muted" style={{ animationDelay: `${i * 160}ms` }} />)}
      </div>
    </div>
  );
}

/**
 * Separador de dia, como no WhatsApp.
 *
 * Sem ele a conversa é um rolo contínuo: o atendente lê "às 14:20" e não sabe se foi hoje ou
 * há três semanas — e essa diferença muda o que ele responde.
 */
/**
 * Fim de um atendimento no meio da conversa: quem encerrou, com que resultado e quando. Com
 * `seguinte`, avisa que as mensagens de baixo já são outro atendimento.
 */
/**
 * Ligação registrada na conversa (docs/ligacoes.md), no meio do chat como no WhatsApp. Sem ações:
 * não é mensagem. "recebida" com mais de 2 min = o evento de fim não chegou; mostra neutro.
 */
export function LinhaDeLigacao({ m }: { m: Message }) {
  const c = (m.content ?? null) as unknown as { isVideo?: boolean; outcome?: 'ringing' | 'answered' | 'missed' | 'rejected' } | null;
  const tocandoAinda = c?.outcome === 'ringing' && Date.now() - new Date(m.createdAt).getTime() < 120_000;
  const perdida = c?.outcome === 'missed' || c?.outcome === 'rejected';
  const texto = c?.outcome === 'ringing' && !tocandoAinda ? (c.isVideo ? 'Chamada de vídeo recebida' : 'Ligação de voz recebida') : (m.text ?? 'Ligação').replace(/^\S+\s/, '');
  const hora = new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const Icone = perdida ? PhoneMissed : c?.isVideo ? Video : Phone;
  return (
    <div className="flex justify-center py-1.5 select-none">
      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium shadow-sm bg-panel ${perdida ? 'text-danger' : 'text-muted'}`}>
        <Icone size={13} className={tocandoAinda ? 'animate-pulse text-ok' : ''} />
        {tocandoAinda ? `${c?.isVideo ? 'Chamada de vídeo' : 'Ligação'} chamando…` : texto}
        <span className="text-faint">· {hora}</span>
      </span>
    </div>
  );
}

/** Aviso do grupo ("Vitória adicionou João"): linha no meio da conversa, como no WhatsApp (docs/grupos.md). */
export function LinhaDeAviso({ m }: { m: Message }) {
  const hora = new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="flex justify-center py-1.5 select-none">
      <span className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium shadow-sm bg-panel text-muted text-center">
        <Users size={13} className="shrink-0" />
        <span className="break-words">{m.text ?? 'Aviso do grupo'}</span>
        <span className="text-faint shrink-0">· {hora}</span>
      </span>
    </div>
  );
}

/**
 * Linha "Atendimento encerrado". Para quem dá feedback (`reviews.manage`), o atalho fica aqui
 * (docs/feedback-de-atendimento.md#onde-dar): discreto — aparece ao passar o mouse (sempre no
 * toque) — e, com feedback já dado, vira o contador 📋 n à vista.
 */
export function MarcoDeAtendimento({ e, seguinte, onFeedback, feedbacks = 0 }: { e: ConversationEvent; seguinte?: boolean; onFeedback?: () => void; feedbacks?: number }) {
  const labels = useOutcomeLabels();
  const resultado = e.outcome === 'won' || e.outcome === 'lost' ? labels[e.outcome] : null;
  const quando = new Date(e.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="group/marco flex flex-col items-center gap-1 py-2 select-none">
      <div className="flex w-full items-center gap-2">
        <span className="h-px flex-1 bg-line" />
        <span className="text-[11px] font-semibold text-muted bg-panel/90 rounded-full px-2.5 py-0.5 shadow-sm text-center">
          Atendimento encerrado{resultado && ` · ${resultado}`}{e.actor && ` · ${e.actor.name}`} · {quando}
        </span>
        {onFeedback && (
          <button type="button" onClick={onFeedback}
            title={feedbacks ? `${feedbacks} feedback(s) neste atendimento — dar outro` : `Dar feedback para ${e.actor?.name ?? 'o atendente'} sobre este atendimento`}
            className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold shadow-sm transition-opacity',
              feedbacks ? 'bg-accent-soft text-accent-ink' : 'bg-panel/90 text-muted hover:text-accent-ink opacity-0 group-hover/marco:opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-100')}>
            <ClipboardCheck size={12} />{feedbacks ? feedbacks : 'Dar feedback'}
          </button>
        )}
        <span className="h-px flex-1 bg-line" />
      </div>
      {seguinte && <span className="text-[10.5px] uppercase tracking-wider text-faint">novo atendimento</span>}
    </div>
  );
}

export function SeparadorDeDia({ data }: { data: string }) {
  return (
    <div data-dia={data} className="dia-sep flex items-center gap-3 py-2 select-none">
      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted bg-panel/80 rounded-full px-2.5 py-0.5 shadow-sm">{rotuloDoDia(data)}</span>
    </div>
  );
}

/** Ponto em que a conversa passou a outro número (docs/troca-de-numero.md). */
export function SeparadorDeNumero({ label, recebida }: { label: string; recebida: boolean }) {
  return (
    <div className="flex items-center gap-2 py-2 select-none">
      <span className="h-px flex-1 bg-line" />
      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-accent-ink bg-accent-soft rounded-full px-2.5 py-0.5 max-w-[80%]">
        <Smartphone size={12} className="shrink-0" />
        <span className="truncate">{recebida ? 'O cliente escreveu pelo número' : 'Daqui em diante pelo número'} <b>{label}</b></span>
      </span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

export function rotuloDoDia(iso: string) {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(hoje); ontem.setDate(hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  // dentro da semana o dia da semana diz mais que a data: "terça" se localiza melhor que 30/09
  if ((hoje.getTime() - d.getTime()) / 86_400_000 < 7) return d.toLocaleDateString('pt-BR', { weekday: 'long' });
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() === hoje.getFullYear() ? undefined : 'numeric' });
}

export function mudouODia(anterior: Message | undefined, atual: Message) {
  if (!anterior) return true;
  return new Date(anterior.createdAt).toDateString() !== new Date(atual.createdAt).toDateString();
}

/** Selos no topo da conversa: os tickets que nasceram dela, com a situação de agora. */
export function TicketsDaConversa({ tickets }: { tickets: ConversationTicket[] }) {
  if (!tickets.length) return null;
  const ativos = tickets.filter((t) => t.status !== 'resolved' && t.status !== 'canceled');
  const mostrar = (ativos.length ? ativos : tickets).slice(0, 2);
  const resto = tickets.length - mostrar.length;
  return (
    <div className="hidden sm:flex items-center gap-1 shrink-0">
      {mostrar.map((t) => (
        <Link key={t.id} href={`/tickets?ver=${t.id}`} title={`${t.title} — ${TICKET_STATUS_LABEL[t.status]}`} className="inline-flex items-center gap-1 text-[11px] font-semibold rounded-full px-2.5 py-1 bg-accent-soft text-accent-ink hover:ring-1 hover:ring-accent/40">
          <TicketIcon size={11} /> #{t.number} <span className="font-normal">{TICKET_STATUS_LABEL[t.status]}</span>
        </Link>
      ))}
      {resto > 0 && <Link href={`/tickets?ver=${tickets[0].id}`} className="text-[11px] text-muted hover:text-ink" title={tickets.map((t) => `#${t.number} ${t.title} (${TICKET_STATUS_LABEL[t.status]})`).join('\n')}>+{resto}</Link>}
    </div>
  );
}

/** "N mensagens não lidas": onde a conversa abre (docs/08-frontend.md#não-lidas). */
export function SeparadorNaoLidas({ n }: { n: number }) {
  return (
    <div id="nao-lidas" className="flex items-center gap-3 py-2 select-none">
      <span className="h-px flex-1 bg-accent/30" />
      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-accent-ink bg-accent-soft rounded-full px-2.5 py-0.5 shadow-sm">
        {n === 1 ? '1 mensagem não lida' : `${n} mensagens não lidas`}
      </span>
      <span className="h-px flex-1 bg-accent/30" />
    </div>
  );
}
