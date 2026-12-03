'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { FileText, Download, RefreshCw, Reply, SmilePlus, Forward, Lock, StickyNote, Trash2, Ban, Eye, EyeOff, Maximize2, Pencil, Mail, AtSign } from 'lucide-react';
import Link from 'next/link';
import { Ticket as TicketIcon } from 'lucide-react';
import { TICKET_STATUS_LABEL, type MessageContent } from '@atendo/shared';
import { type ConversationTicket } from '@/lib/hooks';
import { Check, CheckCheck, Clock, AlertCircle, CircleDashed, Play, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useResend, useReact, useDeletedOriginal, useGroupMembers, openMediaInTab, downloadMedia, type Message } from '@/lib/hooks';
import { nomearMencoes } from './useGroupMention';
import { SecureMediaChip } from './SecureMediaChip';
import { AudioMessage } from './AudioMessage';
import { AudioTranscript } from './AudioTranscript';
import { structuredBody, ForwardedLabel } from './messages/MessageContent';
import { messagePreview } from '@atendo/shared';

import { LinhaDeAviso, LinhaDeLigacao } from './TimelineMarkers';
import { ASSINATURA, resumoDaMensagem, irParaMensagem } from './message-utils';

/** Texto da bolha; em grupo, "@5534…"/"@<lid>" de quem está no grupo vira "@Nome" (docs/grupos.md#mencionar-pelo-painel). */
function TextoDaMensagem({ texto, conversationId, out }: { texto: string; conversationId: string; out: boolean }) {
  const temMencao = /@\d{5,}/.test(texto);
  const membros = useGroupMembers(conversationId, temMencao).data;
  const t = temMencao ? nomearMencoes(texto, membros) : texto;
  return out ? <TextoAssinado texto={t} /> : <ComLinks texto={t} />;
}

function TextoAssinado({ texto }: { texto: string }) {
  const m = ASSINATURA.exec(texto);
  if (!m) return <ComLinks texto={texto} />;
  return <><span className="font-bold">{m[1].trim()}:</span>{'\n'}<ComLinks texto={texto.slice(m[0].length)} /></>;
}

/** `http://` ou `https://` até o próximo espaço. Só esses esquemas: `javascript:` nunca vira link. */
const URL_RE = /(https?:\/\/[^\s<>"]+)/gi;

/**
 * Pontuação colada no fim não faz parte do link ("veja https://site.com." ou "(https://site.com)"),
 * como o WhatsApp faz. Parêntese só sai se estiver sobrando (links da Wikipédia têm "(...)").
 */
function aparar(url: string): [string, string] {
  let u = url;
  while (u.length) {
    const c = u[u.length - 1];
    if ('.,;:!?\'"*_~'.includes(c)) u = u.slice(0, -1);
    else if (c === ')' && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else break;
  }
  return [u, url.slice(u.length)];
}

/** Texto com os endereços clicáveis (abrem em outra aba). O resto do texto sai igual. */
export function ComLinks({ texto }: { texto: string }) {
  const partes = texto.split(URL_RE);
  if (partes.length === 1) return <>{texto}</>;
  return (
    <>
      {partes.map((p, i) => {
        if (i % 2 === 0) return p && <Fragment key={i}>{p}</Fragment>;
        const [url, resto] = aparar(p);
        return (
          <Fragment key={i}>
            <a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 break-all hover:opacity-80" onClick={(e) => e.stopPropagation()}>{url}</a>
            {resto}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * Quem precisa ler a nota e se já leu (docs/notas-internas.md#leitura): o atendente da conversa e
 * os citados com @. Sem ninguém, diz isso — antes a nota ia para o histórico e ninguém sabia se
 * alguém tinha visto.
 */
function LeituraDaNota({ m }: { m: Message }) {
  const r = m.noteReceipts ?? [];
  const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (!r.length) {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-warn-ink/80">
        <AtSign size={11} className="shrink-0" />
        <span>Ninguém foi avisado — cite com <b>@Nome</b> para chamar alguém.</span>
      </div>
    );
  }
  const lidas = r.filter((x) => x.readAt).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={cn('text-[10.5px] font-semibold uppercase tracking-wide', lidas === r.length ? 'text-ok' : 'text-warn-ink/80')}>
        {lidas === r.length ? (r.length > 1 ? 'Todos leram' : 'Lida') : `Leitura ${lidas}/${r.length}`}
      </span>
      {r.map((x) => (
        <span key={x.userId} title={x.readAt ? `${x.userName} leu em ${hora(x.readAt)}` : `${x.userName} ainda não abriu a conversa`}
          className={cn('inline-flex items-center gap-1 rounded-full pl-0.5 pr-2 py-0.5 text-[10.5px] font-semibold', x.readAt ? 'bg-ok-soft text-ok' : 'bg-panel/80 text-warn-ink ring-1 ring-warn/40')}>
          <span className={cn('grid place-items-center w-4 h-4 rounded-full text-[9px] font-bold text-white', x.readAt ? 'bg-ok' : 'bg-warn')}>{x.userName.trim().charAt(0).toUpperCase()}</span>
          {x.userName.split(' ')[0]}
          {x.readAt ? <><CheckCheck size={11} /><span className="tnum font-normal opacity-80">{hora(x.readAt)}</span></> : <><Clock size={11} /><span className="font-normal">não leu</span></>}
        </span>
      ))}
    </div>
  );
}

/** Texto da nota com as @menções destacadas (quem foi chamado salta aos olhos). */
function TextoDaNota({ texto }: { texto: string }) {
  const partes = texto.split(/(@[\p{L}\p{N}_.-]+)/u);
  // só é menção com espaço (ou nada) antes: "ana@loja.com" continua e-mail
  const mencao = (i: number) => partes[i].startsWith('@') && (i === 0 || /(^|\s)$/.test(partes[i - 1]));
  return (
    <p className="whitespace-pre-wrap break-words text-ink leading-relaxed">
      {partes.map((p, i) => (mencao(i)
        ? <span key={i} className="rounded px-1 py-px bg-warn/20 text-warn-ink font-semibold">{p}</span>
        : <span key={i}><ComLinks texto={p} /></span>))}
    </p>
  );
}

/** quanto arrastar para responder, e o máximo que a bolha anda */
const ARRASTE_RESPONDE = 64;
const ARRASTE_MAX = 96;

/**
 * Arrastar a bolha para a direita responde a mensagem, como no WhatsApp do celular. Só com o dedo
 * (ou caneta): com o mouse, arrastar sobre o texto é selecionar, e isso continua funcionando.
 * `touch-action: pan-y` no elemento deixa a rolagem vertical com o navegador e o gesto lateral
 * com a gente; o gesto só "pega" quando começa claramente para o lado.
 */
function useArrastarParaResponder(onResponder?: () => void) {
  const [dx, setDx] = useState(0);
  const ini = useRef<{ x: number; y: number; id: number; lateral: boolean | null; avisou: boolean } | null>(null);
  if (!onResponder) return { dx: 0, handlers: {} };
  const fim = () => {
    const s = ini.current;
    ini.current = null;
    if (s?.lateral && dx >= ARRASTE_RESPONDE) onResponder();
    setDx(0);
  };
  return {
    dx,
    handlers: {
      style: { touchAction: 'pan-y' } as React.CSSProperties,
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') return;
        ini.current = { x: e.clientX, y: e.clientY, id: e.pointerId, lateral: null, avisou: false };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = ini.current;
        if (!s || s.id !== e.pointerId) return;
        const mx = e.clientX - s.x;
        const my = e.clientY - s.y;
        if (s.lateral === null) {
          if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
          s.lateral = mx > 0 && Math.abs(mx) > Math.abs(my) * 1.5;
          if (!s.lateral) { ini.current = null; return; }
        }
        const d = Math.max(0, Math.min(ARRASTE_MAX, mx));
        // vibração curta ao passar do ponto, como no WhatsApp (onde o aparelho deixa)
        if (d >= ARRASTE_RESPONDE && !s.avisou) { s.avisou = true; navigator.vibrate?.(10); }
        setDx(d);
      },
      onPointerUp: fim,
      onPointerCancel: fim,
    },
  };
}

export function Bubble({ m, canResend, onVerMidia, onResponder, onEncaminhar, onApagar, onEditar, onNaoLida, onTicket, ticketsDaqui, podeVerApagada, citada, contato }: { m: Message; canResend: boolean; onVerMidia?: (url: string) => void; onResponder?: (m: Message) => void; onEncaminhar?: (m: Message) => void; onApagar?: (m: Message) => void; onEditar?: (m: Message) => void; onNaoLida?: (m: Message) => void; onTicket?: (m: Message) => void; ticketsDaqui?: ConversationTicket[]; podeVerApagada: boolean; citada?: Message; contato: string }) {
  const out = m.direction === 'out';
  const resend = useResend();
  const arraste = useArrastarParaResponder(onResponder && !m.internal && !m.deletedAt ? () => onResponder(m) : undefined);
  if (m.type === 'call') return <LinhaDeLigacao m={m} />;
  if (m.type === 'system') return <LinhaDeAviso m={m} />;
  const estruturado = structuredBody(m);
  if (m.deletedAt) return <MensagemApagada m={m} podeVer={podeVerApagada} />;
  const marco = (m.content as MessageContent | null)?.kind === 'ticket' ? (m.content as Extract<MessageContent, { kind: 'ticket' }>) : null;
  if (m.internal && marco && !m.deletedAt) return <MarcoDeTicket m={m} c={marco} />;
  if (m.internal) {
    // `author` some se o usuário for removido; `authorName` é o nome gravado na nota.
    // Sem nenhum dos dois = aviso do sistema (fluxo, agenda).
    const autor = m.author?.name ?? m.authorName;
    const hora = new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return (
      <div id={`msg-${m.id}`} className="flex justify-center my-2">
        <div className="group/nota relative w-full max-w-[78%] min-w-[240px] overflow-hidden rounded-xl border border-warn/40 bg-warn-soft shadow-sm">
          {/* faixa lateral: identifica a nota de longe, sem depender do texto */}
          <span className="absolute left-0 top-0 bottom-0 w-1 bg-warn" aria-hidden />
          <div className="flex items-center gap-2 pl-4 pr-2.5 pt-2 pb-1.5">
            <span className={cn('grid place-items-center w-7 h-7 rounded-full shrink-0 text-white text-[11px] font-bold shadow-sm', autor ? 'bg-warn' : 'bg-warn/70')}>
              {autor ? autor.trim().charAt(0).toUpperCase() : <StickyNote size={13} />}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-[12.5px] font-semibold text-ink truncate">{autor ?? 'Aviso automático do sistema'}</div>
              <div className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-warn-ink/80"><Lock size={9} /> Nota interna · só a equipe vê</div>
            </div>
            <span className="tnum text-[10.5px] text-warn-ink/70 self-start mt-0.5">{hora}</span>
            {onApagar && <button type="button" onClick={() => onApagar(m)} title="Apagar nota" aria-label="Apagar nota" className="self-start text-warn-ink/50 hover:text-danger p-0.5 opacity-0 group-hover/nota:opacity-100 focus:opacity-100 transition-opacity"><Trash2 size={13} /></button>}
          </div>
          <div className="pl-4 pr-3 pb-2 text-[13px] space-y-1.5">
            {m.mediaUrl && m.mediaMime?.startsWith('image/') && (
              <button type="button" onClick={() => onVerMidia?.(m.mediaUrl!)} title="Ampliar imagem" className="block rounded-lg overflow-hidden border border-warn/30 bg-panel/60 hover:opacity-95">
                <img src={m.mediaUrl} alt={m.mediaName ?? 'Imagem da nota'} className="max-h-64 max-w-full object-contain" loading="lazy" />
              </button>
            )}
            {m.text && <TextoDaNota texto={m.text} />}
          </div>
          {autor && (
            <div className="pl-4 pr-3 py-1.5 border-t border-warn/25 bg-panel/40">
              <LeituraDaNota m={m} />
            </div>
          )}
        </div>
      </div>
    );
  }
  // figurinha como no WhatsApp: solta, sem balão, com a hora numa pílula
  const figurinha = m.type === 'sticker' && !!m.mediaUrl && !estruturado && !m.text && !m.quoted && !m.quotedId && !citada && !m.forwarded;
  return (
    <div className="relative" {...arraste.handlers}>
    {arraste.dx > 0 && (
      <span className="absolute left-1 top-1/2 -translate-y-1/2 grid place-items-center w-7 h-7 rounded-full bg-panel border border-line text-muted shadow-sm pointer-events-none"
        style={{ opacity: Math.min(1, arraste.dx / ARRASTE_RESPONDE), transform: `translateY(-50%) scale(${arraste.dx >= ARRASTE_RESPONDE ? 1.1 : 0.85})` }} aria-hidden>
        <Reply size={14} />
      </span>
    )}
    <div id={`msg-${m.id}`} className={cn('group flex items-center gap-1 rounded-lg transition-colors duration-700', out ? 'justify-end' : 'justify-start')}
      style={arraste.dx ? { transform: `translateX(${arraste.dx}px)` } : { transition: 'transform 150ms ease-out, background-color 700ms' }}>
      {out && <AcoesDaBolha m={m} out onResponder={onResponder} onEncaminhar={onEncaminhar} onApagar={onApagar} onEditar={onEditar} onTicket={onTicket} podeReagir={canResend} />}
      <div className={cn('relative max-w-[72%] text-[13px]', m.reactions?.length && 'mb-3', figurinha ? '' : 'px-2.5 py-1.5', figurinha ? '' : out ? 'bub-out text-chat-out-ink rounded-2xl rounded-br-md' : 'bub-in bg-chat-in text-chat-in-ink rounded-2xl rounded-bl-md')}>
        {!out && m.senderName && <span className="block text-[11.5px] font-semibold text-accent truncate" title={m.senderPhone ?? undefined}>{m.senderName}</span>}
        {m.forwarded && <ForwardedLabel score={m.forwardingScore} />}
        <Citacao m={m} citada={citada} contato={contato} onVerMidia={onVerMidia} />
        {estruturado ?? (
          <>
            <MediaBody m={m} onVerMidia={onVerMidia} />
            {m.text && <p className="whitespace-pre-wrap break-words"><TextoDaMensagem texto={m.text} conversationId={m.conversationId} out={out} /></p>}
            {out && m.type === 'text' && <SecureMediaChip conversationId={m.conversationId} text={m.text} onVerMidia={onVerMidia} />}
          </>
        )}
        <div className={cn('flex items-center justify-end gap-1 mt-0.5 text-[10px] tnum font-mono', figurinha ? 'w-fit ml-auto rounded-full bg-black/45 text-white px-1.5 py-px' : out ? 'text-chat-out-ink/75' : 'text-faint')}>
          {m.editedAt && <span className="italic font-sans" title={`Editada em ${new Date(m.editedAt).toLocaleString('pt-BR')}`}>editada</span>}
          {new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
          {out && <StatusIcon status={m.status} error={m.error} />}
        </div>
        {/* o "momento" em que a conversa virou ticket: selo na própria mensagem */}
        {!!ticketsDaqui?.length && (
          <div className="flex flex-wrap justify-end gap-1 mt-1">
            {ticketsDaqui.map((t) => (
              <Link key={t.id} href={`/tickets?ver=${t.id}`} title={`${t.title} — ${TICKET_STATUS_LABEL[t.status]}`} className="inline-flex items-center gap-1 rounded-full bg-panel/80 text-ink border border-line px-1.5 py-px text-[10.5px] font-semibold hover:bg-panel">
                <TicketIcon size={10} /> #{t.number} · {TICKET_STATUS_LABEL[t.status]}
              </Link>
            ))}
          </div>
        )}
        {(m.status === 'failed' || (m.error && !m.mediaUrl)) && (
          <p className={cn('text-[10px] mt-0.5 flex items-center gap-2', out ? 'text-danger-ink bg-danger-soft rounded px-1.5 py-0.5' : 'text-danger')}>
            <span className="flex-1">{m.error ?? 'Falha ao enviar'}</span>
            {m.status === 'failed' && canResend && (
              <button onClick={() => resend.mutateAsync({ conversationId: m.conversationId, messageId: m.id }).catch(toast.err)} disabled={resend.isPending} className="inline-flex items-center gap-1 rounded bg-panel/70 px-1.5 py-0.5 text-danger-ink hover:bg-panel">
                <RefreshCw size={10} className={resend.isPending ? 'animate-spin' : ''} /> Tentar novamente
              </button>
            )}
          </p>
        )}
        {/* reação fica pendurada na borda da bolha, como no WhatsApp */}
        {!!m.reactions?.length && (
          <div className={cn('absolute -bottom-3.5 flex items-center gap-0.5 rounded-full bg-panel border border-line shadow-sm px-1.5 py-px text-[13px] leading-none', out ? 'right-2' : 'left-2')} title={m.reactions.map((r) => `${r.emoji} ${r.fromMe ? 'você' : 'contato'}`).join(' · ')}>
            {m.reactions.map((r) => <span key={`${r.fromMe}`}>{r.emoji}</span>)}
          </div>
        )}
      </div>
      {!out && <AcoesDaBolha m={m} out={false} onResponder={onResponder} onEncaminhar={onEncaminhar} onApagar={onApagar} onNaoLida={onNaoLida} onTicket={onTicket} podeReagir={canResend} />}
    </div>
    </div>
  );
}

/**
 * O que fica no lugar da mensagem apagada: ela não some sem rastro (docs/apagar-mensagens.md).
 * A API já manda sem conteúdo; quem tem `conversations.view_deleted` pode abrir o original.
 */
function MensagemApagada({ m, podeVer }: { m: Message; podeVer: boolean }) {
  const [vendo, setVendo] = useState(false);
  const original = useDeletedOriginal(m, podeVer && vendo);
  const quando = new Date(m.deletedAt!).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const lado = m.internal ? 'justify-center' : m.direction === 'out' ? 'justify-end' : 'justify-start';
  const o = original.data;
  return (
    <div id={`msg-${m.id}`} className={cn('flex my-0.5', lado)}>
      <div className="max-w-[72%] rounded-2xl border border-dashed border-line bg-panel/70 px-2.5 py-1.5 text-[12px] text-muted italic">
        <div className="flex items-center gap-1.5">
          <Ban size={12} className="shrink-0" />
          <span className="flex-1 min-w-0">
            {m.internal ? 'Nota apagada' : 'Mensagem apagada'} por <b className="not-italic">{m.deletedByName ?? 'usuário removido'}</b> em <span className="tnum not-italic">{quando}</span>
            {m.deletedForEveryone && ' · também no WhatsApp do contato'}
          </span>
          {podeVer && (
            <button type="button" onClick={() => setVendo((v) => !v)} title={vendo ? 'Esconder o original' : 'Ver o conteúdo original (auditoria)'} aria-label={vendo ? 'Esconder o original' : 'Ver o original'} className="not-italic text-faint hover:text-ink p-0.5">
              {vendo ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
          )}
        </div>
        {vendo && (
          <div className="mt-1.5 not-italic text-ink border-t border-line pt-1.5">
            {original.isLoading && <span className="text-muted">Carregando…</span>}
            {original.error && <span className="text-danger">{original.error instanceof Error ? original.error.message : 'Não foi possível carregar o original'}</span>}
            {o && (
              <>
                {o.mediaUrl && (o.type === 'image' || o.type === 'sticker'
                  ? <img src={o.mediaUrl} alt="" className="rounded-md max-h-48 max-w-full object-contain mb-1" />
                  : <a href={o.mediaUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-accent hover:underline mb-1"><FileText size={13} /> {o.mediaName ?? labelOf(o.type)}</a>)}
                <p className="whitespace-pre-wrap break-words">{messagePreview({ type: o.type, text: o.text, content: o.content, mediaName: o.mediaName })}</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Ações que aparecem no hover, do lado de fora da bolha (para não roubar espaço do texto).
 * Ficam do lado de dentro da conversa: à esquerda das enviadas, à direita das recebidas.
 * Só para mensagem que chegou ao WhatsApp — sem `externalId` não há o que citar nem reagir.
 * Apagar é a exceção: pendente (cancela o envio) e com falha também saem do histórico.
 */
function AcoesDaBolha({ m, out, onResponder, onEncaminhar, onApagar, onEditar, onNaoLida, onTicket, podeReagir }: { m: Message; out: boolean; onResponder?: (m: Message) => void; onEncaminhar?: (m: Message) => void; onApagar?: (m: Message) => void; onEditar?: (m: Message) => void; onNaoLida?: (m: Message) => void; onTicket?: (m: Message) => void; podeReagir: boolean }) {
  const apagar = onApagar && <BotaoAcao titulo="Apagar" onClick={() => onApagar(m)}><Trash2 size={14} /></BotaoAcao>;
  // editar vale também na fila (sem `externalId`): o texto novo é o que sai
  const editar = onEditar && <BotaoAcao titulo="Editar" onClick={() => onEditar(m)}><Pencil size={14} /></BotaoAcao>;
  // ticket a partir desta mensagem: ela vira o "momento" guardado no ticket (docs/tickets.md)
  const ticket = onTicket && <BotaoAcao titulo="Abrir ticket a partir desta mensagem" onClick={() => onTicket(m)}><TicketIcon size={14} /></BotaoAcao>;
  if (!m.externalId) return apagar || editar || ticket ? <div className="flex items-center shrink-0">{apagar}{editar}{ticket}</div> : null;
  const reagir = podeReagir && m.status !== 'pending' && m.status !== 'failed' && <BotaoReagir m={m} out={out} />;
  const responder = onResponder && <BotaoResponder m={m} onResponder={onResponder} />;
  // figurinha não sai pelos providers; o resto vira envio normal (mídia, texto ou link)
  const encaminhar = onEncaminhar && <BotaoAcao titulo="Encaminhar" onClick={() => onEncaminhar(m)}><Forward size={14} /></BotaoAcao>;
  // só nas recebidas: é o que o contato mandou que fica pendente de leitura
  const naoLida = onNaoLida && !out && <BotaoAcao titulo="Marcar como não lida a partir daqui" onClick={() => onNaoLida(m)}><Mail size={14} /></BotaoAcao>;
  return <div className="flex items-center shrink-0">{out ? <>{apagar}{editar}{ticket}{encaminhar}{reagir}{responder}</> : <>{responder}{reagir}{encaminhar}{ticket}{naoLida}{apagar}</>}</div>;
}

function BotaoAcao({ titulo, onClick, children }: { titulo: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={titulo} aria-label={titulo} className="opacity-0 group-hover:opacity-100 text-faint hover:text-ink shrink-0 p-1">
      {children}
    </button>
  );
}

/** Os mesmos do atalho do WhatsApp: cobre quase toda reação que um atendimento precisa. */
const REACOES = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/**
 * Reagir com emoji. Escolher o mesmo emoji que já está lá retira a reação, como no WhatsApp.
 * O menu fica aberto mesmo sem hover (senão some quando o mouse sai da linha) e fecha ao
 * clicar fora.
 */
function BotaoReagir({ m, out }: { m: Message; out: boolean }) {
  const [aberto, setAberto] = useState(false);
  const caixaRef = useRef<HTMLDivElement>(null);
  const reagir = useReact();
  const minha = m.reactions?.find((r) => r.fromMe)?.emoji;

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!caixaRef.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  function escolher(emoji: string) {
    setAberto(false);
    reagir.mutateAsync({ conversationId: m.conversationId, messageId: m.id, emoji: emoji === minha ? '' : emoji }).catch(toast.err);
  }

  return (
    <div ref={caixaRef} className="relative">
      <button type="button" onClick={() => setAberto((a) => !a)} disabled={reagir.isPending} title="Reagir" aria-label="Reagir" className={cn('text-faint hover:text-ink shrink-0 p-1', aberto ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}>
        <SmilePlus size={14} />
      </button>
      {aberto && (
        <div className={cn('absolute bottom-full mb-1 z-20 flex gap-0.5 rounded-full border border-line bg-panel shadow-lg px-1.5 py-1', out ? 'right-0' : 'left-0')}>
          {REACOES.map((e) => (
            <button key={e} type="button" onClick={() => escolher(e)} title={e === minha ? 'Retirar reação' : undefined} className={cn('text-lg leading-none rounded-full p-1 hover:bg-field', e === minha && 'bg-accent-soft')}>
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BotaoResponder({ m, onResponder }: { m: Message; onResponder: (m: Message) => void }) {
  return (
    <button type="button" onClick={() => onResponder(m)} title="Responder" aria-label="Responder" className="opacity-0 group-hover:opacity-100 text-faint hover:text-ink shrink-0 p-1">
      <Reply size={14} />
    </button>
  );
}

/**
 * O trecho citado dentro da bolha.
 *
 * Três origens, em ordem de preferência: a mensagem que temos no histórico, o texto que o
 * provider mandou junto (`quotedPreview`) e, no fim, um rótulo genérico. A segunda existe
 * por causa do **status**: o story some em 24h e não é mensagem da conversa, então sem o
 * texto guardado sobraria "quero esse" sem ninguém saber o quê. Pelo mesmo motivo a foto/vídeo
 * do status vem guardada (`quoted.mediaUrl`) e abre no visualizador.
 */
function Citacao({ m, citada, contato, onVerMidia }: { m: Message; citada?: Message; contato: string; onVerMidia?: (url: string) => void }) {
  const q = m.quoted;
  if (!q && !m.quotedId && !m.quotedPreview) return null;
  const texto = q?.preview || (citada ? resumoDaMensagem(citada) : m.quotedPreview) || 'Mensagem';
  const fromStatus = q?.fromStatus ?? m.quotedFromStatus;
  const direcao = q?.direction ?? citada?.direction;
  const autor = fromStatus ? contato : q?.authorName ?? (direcao === 'out' ? 'Você' : direcao === 'in' ? contato : 'Mensagem citada');
  const alvo = q?.messageId ?? citada?.id;
  const conteudo = (
    <>
      <div className="text-[10.5px] font-semibold opacity-80">{autor}</div>
      <div className="text-[11.5px] opacity-80 line-clamp-2 break-words">{texto}</div>
    </>
  );
  const caixa = 'mb-1 block w-full text-left rounded-md border-l-[3px] border-accent bg-black/5 dark:bg-white/10 px-2 py-1';
  if (fromStatus) {
    const midia = q?.mediaUrl;
    // tipo sem URL: o worker ainda está baixando o status
    const baixando = !midia && !!q?.mediaType;
    return (
      <div className="mb-1">
        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10.5px] font-semibold text-accent">
          <CircleDashed size={11} /> Respondido do seu Stories
        </div>
        {/* com mídia, o bloco inteiro abre o status no visualizador */}
        <button type="button" disabled={!midia} onClick={() => midia && onVerMidia?.(midia)} title={midia ? 'Ver o status' : undefined} className={cn(caixa, 'mb-0 flex items-center gap-2', midia && 'hover:bg-black/10 dark:hover:bg-white/15 cursor-zoom-in')}>
          <div className="min-w-0 flex-1">{conteudo}</div>
          {baixando && (
            <div className="grid h-14 w-14 shrink-0 place-items-center rounded bg-black/10 dark:bg-white/10" title="Carregando o status…">
              <Loader2 size={16} className="animate-spin opacity-60" />
            </div>
          )}
          {midia && (
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded bg-black/10 dark:bg-white/10">
              {/* atrás da imagem: aparece enquanto o navegador baixa e some quando ela cobre */}
              <Loader2 size={16} className="absolute inset-0 m-auto animate-spin opacity-60" />
              {q?.mediaType === 'video'
                ? <><video src={midia} muted preload="metadata" className="relative h-14 w-14 object-cover" /><Play size={16} className="absolute inset-0 m-auto text-white drop-shadow" /></>
                : <img src={midia} alt="Status respondido" className="relative h-14 w-14 object-cover" />}
            </div>
          )}
        </button>
      </div>
    );
  }
  if (!alvo) return <div className={caixa}>{conteudo}</div>;
  return (
    <button type="button" onClick={() => irParaMensagem(alvo)} title="Ir para a mensagem citada" className={cn(caixa, 'hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer')}>
      {conteudo}
    </button>
  );
}

/**
 * Marco na conversa: o ticket nasceu aqui (ou mudou de situação). Só a equipe vê; leva ao ticket
 * e, se veio de uma mensagem, mostra de qual.
 */
function MarcoDeTicket({ m, c }: { m: Message; c: Extract<MessageContent, { kind: 'ticket' }> }) {
  const aberto = c.event === 'opened';
  return (
    <div id={`msg-${m.id}`} className="flex justify-center my-1.5">
      <div className={cn('max-w-[80%] min-w-[220px] rounded-lg border px-3 py-2 text-[13px] shadow-sm', aberto ? 'border-accent/50 bg-accent-soft' : 'border-line bg-field')}>
        <div className="flex items-center gap-1.5 text-[11px] text-accent-ink mb-1">
          <TicketIcon size={12} className="shrink-0" />
          <b className="flex-1">{aberto ? 'Conversa virou ticket' : `Ticket #${c.number} atualizado`}</b>
          <span className="tnum font-mono text-[10px] text-muted">{new Date(m.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-ink">{(m.text ?? '').replace(/^🎫\s*/, '')}</p>
        <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11.5px]">
          <Link href={`/tickets?ver=${c.ticketId}`} className="text-accent-ink font-semibold hover:underline">Ver ticket #{c.number}</Link>
          {aberto && c.fromMessageId && <button type="button" onClick={() => irParaMensagem(c.fromMessageId!, 'origem')} className="text-muted hover:text-ink hover:underline">Ver mensagem de origem</button>}
          <span className="inline-flex items-center gap-1 text-[10px] text-muted"><Lock size={10} /> Só a equipe vê</span>
        </div>
      </div>
    </div>
  );
}

/** Corpo de mídia da bolha. Sem mediaUrl ainda (download em andamento) mostra placeholder. */
function MediaBody({ m, onVerMidia }: { m: Message; onVerMidia?: (url: string) => void }) {
  // só mídia: localização, contato, botões e afins são desenhados por `structuredBody`
  if (!['image', 'audio', 'video', 'document', 'sticker'].includes(m.type)) return null;
  // histórico importado: arquivo com mais de ~30 dias já saiu do servidor do WhatsApp — não é falha nossa
  if (!m.mediaUrl && m.imported && m.error) return <span className="italic text-muted text-xs" title="Mensagem anterior à conversa no painel: o WhatsApp não guarda mais este arquivo">[{labelOf(m.type)} antigo · o WhatsApp não guarda mais o arquivo]</span>;
  if (!m.mediaUrl) return <span className="italic text-muted text-xs">[{labelOf(m.type)}{m.error ? ' · indisponível' : m.status === 'pending' ? '' : ' · carregando…'}]</span>;
  // abre por cima, não em aba nova: abrir fora tirava o atendente da conversa
  // figurinha no tamanho do WhatsApp; a animada (webp animado) se mexe sozinha no <img>
  if (m.type === 'sticker') {
    return <img src={m.mediaUrl} alt="Figurinha" onClick={() => onVerMidia?.(m.mediaUrl!)} className="w-36 h-36 object-contain cursor-zoom-in" />;
  }
  if (m.type === 'image') {
    return <img src={m.mediaUrl} alt="" onClick={() => onVerMidia?.(m.mediaUrl!)} className="rounded-md max-h-72 max-w-full object-contain mb-1 cursor-zoom-in" />;
  }
  if (m.type === 'audio') return <><AudioMessage src={m.mediaUrl} mine={m.direction === 'out'} /><AudioTranscript m={m} /></>;
  if (m.type === 'video') {
    // o play continua na bolha (clique no vídeo é do player); o botão abre em tela cheia
    return (
      <div className="relative group/video mb-1 w-fit max-w-full">
        <video controls preload="metadata" src={m.mediaUrl} className="rounded-md max-h-72 max-w-full block" />
        {onVerMidia && (
          <button
            type="button"
            onClick={(e) => { e.currentTarget.parentElement?.querySelector('video')?.pause(); onVerMidia(m.mediaUrl!); }}
            className="absolute top-1.5 right-1.5 p-1.5 rounded-md bg-black/55 text-white opacity-80 group-hover/video:opacity-100 hover:bg-black/75"
            title="Abrir em tela cheia"
          >
            <Maximize2 size={14} />
          </button>
        )}
        <BaixarArquivo m={m} className={`absolute top-1.5 ${onVerMidia ? 'right-10' : 'right-1.5'} p-1.5 rounded-md bg-black/55 text-white opacity-80 group-hover/video:opacity-100 hover:bg-black/75`} />
      </div>
    );
  }
  // link novo a cada clique (o da lista vence em ~1 h); nome abre em aba nova, a seta baixa com o nome original
  return (
    <div className="flex items-center gap-2 rounded-md bg-black/5 px-2.5 py-2 mb-1">
      <button type="button" onClick={() => openMediaInTab(m.conversationId, m.id).catch(toast.err)} className="flex items-center gap-2 flex-1 min-w-0 text-left hover:underline" title="Abrir">
        <FileText size={20} className="text-muted shrink-0" />
        <span className="truncate text-xs font-medium flex-1">{m.mediaName ?? labelOf(m.type)}</span>
      </button>
      <BaixarArquivo m={m} className="p-1 rounded text-muted hover:text-ink hover:bg-black/10" />
    </div>
  );
}

/** Botão de baixar com o nome original (documento e vídeo). */
function BaixarArquivo({ m, className }: { m: Message; className: string }) {
  const [baixando, setBaixando] = useState(false);
  return (
    <button
      type="button"
      disabled={baixando}
      onClick={() => { setBaixando(true); downloadMedia(m.conversationId, m.id).catch(toast.err).finally(() => setBaixando(false)); }}
      className={className}
      title="Baixar"
      aria-label="Baixar arquivo"
    >
      {baixando ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
    </button>
  );
}

const labelOf = (t: string) => ({ image: 'imagem', audio: 'áudio', video: 'vídeo', document: 'documento', sticker: 'figurinha', location: 'localização', contact: 'contato' } as Record<string, string>)[t] ?? t;

/**
 * Ticks do WhatsApp: ✓ servidor → ✓✓ aparelho → ✓✓ ciano lido. Vem do webhook de status.
 * `pending` (na fila, esperando o ritmo de proteção do número) já aparece com ✓: o atrasado é
 * intencional e o relógio fazia o atendente achar que travou e mandar de novo. Só a tela mente —
 * a fila segue igual, e se a mensagem não sair vira falha (ícone vermelho) como sempre.
 */
function StatusIcon({ status, error }: { status: string; error?: string | null }) {
  if (status === 'pending') return <span title="Enviada"><Check size={13} /></span>;
  if (status === 'sent') return <span title="Enviada"><Check size={13} /></span>;
  if (status === 'delivered') return <span title="Entregue"><CheckCheck size={13} /></span>;
  if (status === 'read') return <span title="Lida"><CheckCheck size={13} className="text-chat-tick-read" /></span>;
  return <span title={error ? `Falha no envio: ${error}` : 'Falha no envio'}><AlertCircle size={12} className="text-danger" /></span>;
}
