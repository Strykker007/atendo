'use client';
import { useEffect, useRef, useState } from 'react';
import { Paperclip, Zap, Workflow, Pause, Play, CircleStop, Smile, AtSign, Image as ImageIcon, Video, FileText, Search, AlarmClock, Braces, Sticker, Loader2, Bot } from 'lucide-react';
import { SHORTCUT_VARS, VarSyntaxHint } from '@/components/flows/TextWithVars';
import { GlobalVarsMenuSection } from '@/components/variables/GlobalVariables';
import { ScheduleMessageModal } from './ScheduledMessages';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useStartFlowConfirm } from './useStartFlowConfirm';
import { QUICK_REPLY_EVENT, type QuickReplyEventDetail } from './quick-reply-event';
import { FormBadge, openQuickReplyForm } from './QuickReplyFill';
import { replyNeedsForm } from '@atendo/shared';
import {
  useAgents, useActiveRun, useConversationFlows, useHasFeature, useMe, useConversationQuickReplies, useConversation, usePauseBot, useResumeBot, useCancelFlow, botPaused, useCan, useRecentStickers, useAiSeller, useStartAiSeller,
  type QuickReplyItem, type RecentSticker,
} from '@/lib/hooks';

/**
 * Barra de atalhos do campo de mensagem.
 *
 * Fica **abaixo** do campo, como no WhatsApp: a mão está no teclado, e um atalho acima do
 * texto obriga o olho a subir e voltar. Cada botão abre o seu menu ali mesmo, ancorado na
 * barra — nada de abrir modal no meio de uma frase.
 *
 * Antes isto estava espalhado: três botões de mídia soltos acima, o clipe repetindo os mesmos
 * três, fluxo só no painel da direita e resposta rápida só no painel da direita. Quem atende
 * fica no campo de texto, não no painel.
 */

const EMOJIS = ['😀', '😁', '😂', '🙂', '😉', '😊', '😍', '🤔', '😅', '🙏', '👍', '👎', '👋', '💪', '🎉', '✅', '❌', '⚠️', '❤️', '🔥', '⏰', '📌', '📎', '💰', '🚗', '🏠', '📅', '🤝', '😢', '😡'];

export interface ComposerBarProps {
  conversationId: string;
  /** insere texto no campo (no ponto do cursor quando possível) */
  onInserir: (texto: string) => void;
  /** abre o seletor de arquivos já filtrado */
  onEscolherArquivo: (tipos: string) => void;
  enviando?: boolean;
  /** assinatura ligada: o nome do atendente vai junto na mensagem */
  assinando: boolean;
  /** a empresa exige a assinatura: o botão fica ligado e não desliga */
  assinaturaObrigatoria?: boolean;
  onAssinando: (v: boolean) => void;
  /** conteúdo extra à direita (copiloto de IA) */
  direita?: React.ReactNode;
  /** texto do campo: vira a mensagem do agendamento */
  texto: string;
  /** agendou com o texto do campo: limpa o campo */
  onAgendado: () => void;
  /** envia uma figurinha recente (sem o botão quando ausente: nota interna, sem permissão de responder) */
  onFigurinha?: (s: RecentSticker) => void;
}

export function ComposerBar({ conversationId, onInserir, onEscolherArquivo, enviando, assinando, assinaturaObrigatoria, onAssinando, direita, texto, onAgendado, onFigurinha }: ComposerBarProps) {
  const [aberto, setAberto] = useState<'anexo' | 'respostas' | 'fluxos' | 'pausa' | 'emoji' | 'figurinha' | 'mencao' | 'variavel' | null>(null);
  const caixaRef = useRef<HTMLDivElement>(null);
  const [agendando, setAgendando] = useState(false);
  // vendido à parte: só aparece para quem tem no perfil
  const podeAgendar = useCan('conversations.schedule_message');
  const activeRun = useActiveRun(conversationId);
  const conv = useConversation(conversationId).data;
  const pausado = !!conv && botPaused(conv);
  const flows = useHasFeature('flows');
  // fora do menu: o menu fecha no clique, a confirmação de "robô pausado" precisa ficar
  const startFlow = useStartFlowConfirm();

  // clique fora e Esc fecham: menu que só fecha no próprio botão prende a pessoa
  useEffect(() => {
    if (!aberto) return;
    const clique = (e: MouseEvent) => { if (!caixaRef.current?.contains(e.target as Node)) setAberto(null); };
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(null);
    document.addEventListener('mousedown', clique);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', clique); document.removeEventListener('keydown', tecla); };
  }, [aberto]);

  const inserir = (t: string) => { onInserir(t); setAberto(null); };

  return (
    <div ref={caixaRef} className="relative flex items-center gap-0.5 pt-1">
      <Atalho icone={<Paperclip size={16} />} titulo="Anexar" ativo={aberto === 'anexo'} onClick={() => setAberto(aberto === 'anexo' ? null : 'anexo')} />
      <Atalho icone={<Zap size={16} />} titulo="Respostas rápidas" ativo={aberto === 'respostas'} onClick={() => setAberto(aberto === 'respostas' ? null : 'respostas')} />
      {flows.has && (
        <Atalho icone={<Workflow size={16} />} titulo="Disparar fluxo" ativo={aberto === 'fluxos'} onClick={() => setAberto(aberto === 'fluxos' ? null : 'fluxos')} />
      )}
      {/* pausa: menu com pausar / continuar / cancelar. Âmbar quando pausado, para ninguém
          esquecer que o robô está calado nesta conversa */}
      {flows.has && (
        <Atalho
          icone={<Pause size={16} />}
          titulo={pausado ? 'Fluxo pausado — continuar ou cancelar' : activeRun.data ? `Pausar ou cancelar "${activeRun.data.flow.name}"` : 'Pausar os fluxos nesta conversa'}
          ativo={aberto === 'pausa'}
          destaque={pausado}
          onClick={() => setAberto(aberto === 'pausa' ? null : 'pausa')}
        />
      )}
      {podeAgendar && <Atalho icone={<AlarmClock size={16} />} titulo="Agendar mensagem" ativo={agendando} onClick={() => { setAberto(null); setAgendando(true); }} />}
      <Atalho icone={<Smile size={16} />} titulo="Emojis" ativo={aberto === 'emoji'} onClick={() => setAberto(aberto === 'emoji' ? null : 'emoji')} />
      {onFigurinha && <Atalho icone={<Sticker size={16} />} titulo="Figurinhas" ativo={aberto === 'figurinha'} onClick={() => setAberto(aberto === 'figurinha' ? null : 'figurinha')} />}
      <Atalho icone={<Braces size={16} />} titulo="Inserir variável (trocada pelo valor no envio)" ativo={aberto === 'variavel'} onClick={() => setAberto(aberto === 'variavel' ? null : 'variavel')} />
      <Atalho icone={<AtSign size={16} />} titulo="Mencionar alguém da equipe" ativo={aberto === 'mencao'} onClick={() => setAberto(aberto === 'mencao' ? null : 'mencao')} />
      <Atalho
        icone={<span className="text-[15px] font-bold underline underline-offset-2 decoration-2 leading-none">A</span>}
        titulo={assinaturaObrigatoria ? 'Assinatura obrigatória nesta empresa: seu nome vai junto' : assinando ? 'Assinatura ligada: seu nome vai junto' : 'Assinar as mensagens com o seu nome'}
        ativo={assinando}
        onClick={() => { if (!assinaturaObrigatoria) onAssinando(!assinando); }}
      />
      {enviando && <span className="text-[11px] text-muted ml-1">enviando arquivo…</span>}
      <BotaoIaVendedora conversationId={conversationId} />
      <span className="flex-1" />
      {direita}

      {aberto === 'anexo' && (
        <Menu>
          <ItemMenu icone={<ImageIcon size={14} />} onClick={() => { onEscolherArquivo('image/jpeg,image/png,image/webp,image/gif'); setAberto(null); }}>Foto</ItemMenu>
          <ItemMenu icone={<Video size={14} />} onClick={() => { onEscolherArquivo('video/mp4,video/3gpp'); setAberto(null); }}>Vídeo</ItemMenu>
          <ItemMenu icone={<FileText size={14} />} onClick={() => { onEscolherArquivo('application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt'); setAberto(null); }}>Documento</ItemMenu>
        </Menu>
      )}
      {aberto === 'respostas' && <MenuRespostas conversationId={conversationId} onFechar={() => setAberto(null)} />}
      {aberto === 'fluxos' && <MenuFluxos conversationId={conversationId} onStart={startFlow.run} onFechar={() => setAberto(null)} />}
      {startFlow.dialog}
      {aberto === 'pausa' && conv && <MenuPausa conversationId={conversationId} pausado={pausado} pausadoPor={conv.botPausedBy?.name} run={activeRun.data ?? null} onFechar={() => setAberto(null)} />}
      {aberto === 'emoji' && (
        <Menu largura="w-64">
          <div className="grid grid-cols-8 gap-0.5 p-1">
            {EMOJIS.map((e) => (
              // fica aberto para emendar vários; mousedown sem default não tira o foco do campo
              <button key={e} type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => onInserir(e)} className="text-lg rounded hover:bg-field leading-none p-1">{e}</button>
            ))}
          </div>
        </Menu>
      )}
      {aberto === 'figurinha' && onFigurinha && <MenuFigurinhas onEscolher={(s) => { onFigurinha(s); setAberto(null); }} />}
      {aberto === 'mencao' && <MenuMencao onInserir={inserir} />}
      {aberto === 'variavel' && (
        // a API troca no envio (`{{...}}` desconhecida fica como foi escrita) — docs/variaveis.md
        <Menu>
          {SHORTCUT_VARS.map((v) => (
            <button key={v.key} type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => inserir(`{{${v.key}}}`)} className="w-full text-left px-3 py-1.5 hover:bg-field">
              <div className="text-[13px] text-ink">{v.label}</div>
              <div className="font-mono text-[11px] text-muted">{`{{${v.key}}}`}</div>
            </button>
          ))}
          <GlobalVarsMenuSection onPick={(k) => inserir(`{{${k}}}`)} />
          <VarSyntaxHint />
        </Menu>
      )}
      <ScheduleMessageModal open={agendando} onClose={() => setAgendando(false)} conversationId={conversationId} textoInicial={texto} onAgendado={onAgendado} />
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * "Deixar a IA vender" (docs/ia-vendedora.md): um clique e o agente vendedor continua a conversa de
 * onde ela está; o vendedor vai atender outro cliente. Com a IA vendendo, o mesmo lugar vira
 * "Assumir" (encerra o fluxo interno e a conversa fica com quem clicou).
 */
function BotaoIaVendedora({ conversationId }: { conversationId: string }) {
  const feature = useHasFeature('ai_flows');
  const seller = useAiSeller(feature.has);
  const conv = useConversation(conversationId).data;
  const run = useActiveRun(conversationId).data;
  const start = useStartAiSeller();
  const cancelar = useCancelFlow();
  if (!feature.has || !seller.data?.available || !conv || conv.status === 'closed') return null;
  const vendendo = run?.flow.system === 'ai_seller' || (!!seller.data.flowId && run?.flow.id === seller.data.flowId);

  async function clicar() {
    try {
      if (vendendo) {
        await cancelar.mutateAsync(conversationId);
        toast.ok('Você assumiu a conversa de volta');
      } else {
        await start.mutateAsync(conversationId);
        toast.ok(`${seller.data?.agentName ?? 'A IA'} assumiu a venda. Ela devolve a conversa quando o cliente quiser fechar.`);
      }
    } catch (err) { toast.err(err); }
  }

  return (
    <button
      type="button"
      onClick={clicar}
      disabled={start.isPending || cancelar.isPending}
      title={vendendo ? 'A IA está vendendo nesta conversa. Clique para assumir de volta.' : `Passar a conversa para ${seller.data.agentName ?? 'a IA vendedora'}: ela continua de onde parou, e você atende outro cliente`}
      className={cn('ml-1 inline-flex items-center gap-1.5 rounded-lg px-2.5 h-8 text-[12.5px] font-medium transition-colors disabled:opacity-60', vendendo ? 'bg-accent-soft text-accent-ink hover:bg-accent-soft/70' : 'border border-line text-ink hover:bg-field')}
    >
      {start.isPending || cancelar.isPending ? <Loader2 size={14} className="animate-spin" /> : <Bot size={14} />}
      <span className="hidden sm:inline">{vendendo ? 'IA vendendo · Assumir' : 'Deixar a IA vender'}</span>
    </button>
  );
}

function Atalho({ icone, titulo, onClick, ativo, destaque }: { icone: React.ReactNode; titulo: string; onClick: () => void; ativo?: boolean; destaque?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={titulo}
      aria-label={titulo}
      className={cn(
        'w-8 h-8 rounded-lg grid place-items-center transition-colors',
        destaque ? 'text-warn-ink bg-warn-soft hover:bg-warn-soft/70' : ativo ? 'bg-accent-soft text-accent-ink' : 'text-faint hover:text-ink hover:bg-field',
      )}
    >
      {icone}
    </button>
  );
}

/**
 * Menu ancorado acima da barra — sobe, porque abaixo dela é a borda da janela. Altura limitada
 * com rolagem por dentro: lista longa de fluxos/respostas não pode sair pelo topo da tela.
 */
function Menu({ children, largura = 'w-72' }: { children: React.ReactNode; largura?: string }) {
  return (
    <div className={cn('absolute bottom-full left-0 mb-1 z-30 rounded-xl border border-line bg-panel shadow-lg max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain scrollbar-thin', largura)}>
      {children}
    </div>
  );
}

function ItemMenu({ icone, children, onClick }: { icone?: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full flex items-center gap-2 px-3 py-2 text-[13px] text-ink hover:bg-field text-left">
      {icone && <span className="text-faint shrink-0">{icone}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}

/**
 * Respostas rápidas no composer, com as variáveis já resolvidas — vai "Olá, Tiago", não
 * "Olá, {{contact.name}}". O painel da direita continua existindo; isto é para quem está
 * digitando e não quer tirar a mão do campo.
 */
function MenuRespostas({ conversationId, onFechar }: { conversationId: string; onFechar: () => void }) {
  return (
    <Menu largura="w-96">
      <QuickReplyPicker conversationId={conversationId} onEscolhido={onFechar} onCancelar={onFechar} />
    </Menu>
  );
}

/**
 * Seletor de resposta rápida que abre ao digitar `/` no campo de mensagem. Sobe colado ao
 * campo (como um dropdown invertido), com a busca já focada. Clique fora fecha como Esc.
 */
/**
 * Figurinhas recentes da empresa (recebidas e enviadas), sem repetir: um clique envia. Antes a
 * equipe baixava a figurinha e anexava de novo (docs/envio.md#figurinhas).
 */
function MenuFigurinhas({ onEscolher }: { onEscolher: (s: RecentSticker) => void }) {
  const q = useRecentStickers(true);
  return (
    <Menu largura="w-80">
      <div className="px-2 pt-1.5 pb-1 text-[11px] font-semibold text-muted">Figurinhas recentes</div>
      {q.isLoading ? (
        <div className="flex justify-center py-6 text-muted"><Loader2 size={16} className="animate-spin" /></div>
      ) : !q.data?.length ? (
        <p className="px-3 py-4 text-[12px] text-muted">Nenhuma figurinha ainda. As que chegarem ou forem enviadas nas conversas aparecem aqui.</p>
      ) : (
        <div className="grid grid-cols-4 gap-1 p-1 max-h-72 overflow-y-auto scrollbar-thin">
          {q.data.map((s) => (
            <button key={s.id} type="button" onClick={() => onEscolher(s)} title="Enviar figurinha" className="rounded-md hover:bg-field p-1">
              <img src={s.url} alt="Figurinha" loading="lazy" className="w-full aspect-square object-contain" />
            </button>
          ))}
        </div>
      )}
    </Menu>
  );
}

export function QuickReplyPopover({ conversationId, onEscolhido, onCancelar }: { conversationId: string; onEscolhido: () => void; onCancelar: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const clique = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onCancelar(); };
    document.addEventListener('mousedown', clique);
    return () => document.removeEventListener('mousedown', clique);
  }, [onCancelar]);
  return (
    <div ref={ref} className="absolute bottom-full left-0 right-0 mb-2 z-30 rounded-xl border border-line bg-panel shadow-lg max-h-[min(60vh,28rem)] overflow-y-auto overscroll-contain scrollbar-thin">
      <QuickReplyPicker conversationId={conversationId} onEscolhido={onEscolhido} onCancelar={onCancelar} dicas />
    </div>
  );
}

/** Busca + lista navegável pelo teclado (↑ ↓ Enter Esc). Escolher dispara o mesmo evento do painel da direita. */
function QuickReplyPicker({ conversationId, onEscolhido, onCancelar, dicas }: { conversationId: string; onEscolhido: () => void; onCancelar: () => void; dicas?: boolean }) {
  const folders = useConversationQuickReplies(conversationId);
  const me = useMe();
  const conv = useConversation(conversationId).data;
  const [q, setQ] = useState('');
  const [ativo, setAtivo] = useState(0);
  const itensRef = useRef<(HTMLButtonElement | null)[]>([]);
  const todas = (folders.data ?? []).flatMap((f) => f.replies.map((r) => ({ ...r, pasta: f.name })));
  const termo = q.trim().toLowerCase();
  const filtradas = todas.filter((r) => !termo || `${r.title} ${r.body} ${r.pasta}`.toLowerCase().includes(termo));

  useEffect(() => setAtivo(0), [termo]);
  useEffect(() => { itensRef.current[ativo]?.scrollIntoView({ block: 'nearest' }); }, [ativo]);

  const resolver = (r: QuickReplyItem) => {
    const nome = conv?.contact.name ?? conv?.contact.phone ?? '';
    return r.body.replace(/\{\{\s*contact\.name\s*\}\}/g, nome).replace(/\{\{\s*agent\.name\s*\}\}/g, me.data?.name ?? '');
  };

  // mesmo caminho do painel da direita: contagem regressiva e envio (ou só insere, fora do modo de responder)
  const escolher = (r: QuickReplyItem) => {
    // modelo com campos: o formulário (no chat) monta a mensagem
    if (replyNeedsForm(r)) { openQuickReplyForm(r); onEscolhido(); return; }
    const media = r.mediaKey && r.mediaUrl ? { key: r.mediaKey, url: r.mediaUrl, mimeType: r.mediaMime ?? '', fileName: r.mediaName ?? 'arquivo', size: 0 } : undefined;
    window.dispatchEvent(new CustomEvent<QuickReplyEventDetail>(QUICK_REPLY_EVENT, { detail: { title: r.title, text: resolver(r), media } }));
    onEscolhido();
  };

  const tecla = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo((i) => Math.min(i + 1, filtradas.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (filtradas[ativo]) escolher(filtradas[ativo]); }
    // não deixa o Esc chegar nos outros atalhos da tela
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancelar(); }
    // Backspace com a busca vazia = apagar a `/`: fecha sem devolvê-la
    else if (e.key === 'Backspace' && !q) { e.preventDefault(); onEscolhido(); }
  };

  return (
    <>
      <div className="sticky top-0 z-10 bg-panel p-2 border-b border-line flex items-center gap-2">
        <Zap size={14} className="text-accent shrink-0" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={tecla} placeholder="Buscar resposta rápida…" className="w-full bg-transparent text-[13px] focus:outline-none" />
        <Search size={13} className="text-faint shrink-0" />
      </div>
      <div className="py-1">
        {folders.isLoading && <p className="px-3 py-3 text-[12px] text-faint">Carregando…</p>}
        {!folders.isLoading && filtradas.length === 0 && <p className="px-3 py-3 text-[12px] text-faint">{todas.length ? 'Nenhuma resposta encontrada.' : 'Nenhuma resposta rápida cadastrada.'}</p>}
        {filtradas.map((r, i) => (
          <button
            key={r.id}
            ref={(el) => { itensRef.current[i] = el; }}
            type="button"
            onMouseEnter={() => setAtivo(i)}
            onClick={() => escolher(r)}
            className={cn('w-full text-left px-3 py-2 flex items-start gap-2.5', i === ativo ? 'bg-accent-soft' : 'hover:bg-field')}
          >
            <span className={cn('mt-0.5 shrink-0', i === ativo ? 'text-accent-ink' : 'text-faint')}>
              {r.mediaKey ? <Paperclip size={14} /> : <Zap size={14} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-ink truncate">{r.title}</span>
                <FormBadge r={r} />
                <span className="ml-auto shrink-0 rounded bg-field px-1.5 py-px text-[10.5px] text-muted">{r.pasta}</span>
              </span>
              <span className="block text-[11.5px] text-muted line-clamp-2 whitespace-pre-line">{r.body || r.mediaName}</span>
            </span>
          </button>
        ))}
      </div>
      {dicas && (
        <div className="sticky bottom-0 bg-panel border-t border-line px-3 py-1.5 text-[10.5px] text-faint flex gap-3">
          <span><kbd className="font-sans">↑ ↓</kbd> navegar</span><span><kbd className="font-sans">Enter</kbd> usar</span><span><kbd className="font-sans">Esc</kbd> fechar</span>
        </div>
      )}
    </>
  );
}

function MenuFluxos({ conversationId, onStart, onFechar }: { conversationId: string; onStart: (f: { id: string; name: string }, conversationId: string) => Promise<unknown>; onFechar: () => void }) {
  const flows = useConversationFlows(conversationId);
  const lista = (flows.data ?? []).filter((f) => f.isActive && f.showInChat);
  return (
    <Menu>
      {lista.length === 0 && <p className="px-3 py-3 text-[12px] text-faint">Nenhum fluxo marcado como atalho.</p>}
      {lista.map((f) => (
        <ItemMenu
          key={f.id}
          icone={<Workflow size={14} />}
          onClick={() => { void onStart(f, conversationId); onFechar(); }}
        >
          {f.name}
        </ItemMenu>
      ))}
    </Menu>
  );
}

/**
 * Pausa do fluxo nesta conversa (docs/fluxos.md → Pausar o fluxo).
 *
 * Pausar congela o fluxo onde está e cala a automação só aqui; continuar segue do mesmo ponto
 * (a pergunta que esperava resposta volta a esperar, o Aguardar retoma o tempo). Cancelar
 * encerra o fluxo de vez e libera a automação.
 */
function MenuPausa({ conversationId, pausado, pausadoPor, run, onFechar }: {
  conversationId: string;
  pausado: boolean;
  pausadoPor?: string;
  run: { status: string; flow: { name: string } } | null;
  onFechar: () => void;
}) {
  const pausar = usePauseBot();
  const continuar = useResumeBot();
  const cancelar = useCancelFlow();
  const acao = (p: Promise<unknown>, ok: string) => { onFechar(); p.then(() => toast.ok(ok)).catch(toast.err); };
  const congelado = run?.status === 'paused';

  return (
    <Menu>
      <div className="px-3 pt-2 pb-1.5 border-b border-line text-[11.5px] text-muted">
        {pausado
          ? <>Fluxo pausado{pausadoPor && <> por <b className="text-ink">{pausadoPor}</b></>}{congelado && <>: <b className="text-ink">{run!.flow.name}</b> parado onde estava</>}.</>
          : run
            ? <><b className="text-ink">{run.flow.name}</b> {run.status === 'waiting' ? 'esperando o contato' : 'rodando'} nesta conversa.</>
            : 'Nenhum fluxo rodando. Pausar impede que fluxos e respostas automáticas respondam aqui.'}
      </div>
      {pausado ? (
        <ItemMenu icone={<Play size={14} />} onClick={() => acao(continuar.mutateAsync(conversationId), congelado ? 'Fluxo continuando de onde parou' : 'Fluxos liberados nesta conversa')}>
          {congelado ? 'Continuar de onde parou' : 'Retomar fluxos nesta conversa'}
        </ItemMenu>
      ) : (
        <ItemMenu icone={<Pause size={14} />} onClick={() => acao(pausar.mutateAsync({ conversationId, minutes: null }), run ? 'Fluxo pausado' : 'Fluxos pausados nesta conversa')}>
          {run ? 'Pausar fluxo' : 'Pausar fluxos nesta conversa'}
        </ItemMenu>
      )}
      {run && (
        <ItemMenu icone={<CircleStop size={14} />} onClick={() => acao(cancelar.mutateAsync(conversationId), 'Fluxo cancelado — a conversa é sua')}>
          Cancelar fluxo
        </ItemMenu>
      )}
    </Menu>
  );
}

/**
 * Menção à equipe.
 *
 * Insere `@Nome` no texto. Na nota interna o citado é avisado (docs/notas-internas.md#avisos) —
 * lá o campo já sugere a equipe ao digitar "@" (`useMention`). Numa mensagem comum o texto vai
 * para o contato como está.
 */
function MenuMencao({ onInserir }: { onInserir: (t: string) => void }) {
  const agents = useAgents();
  const ativos = (agents.data ?? []).filter((a) => a.isActive);
  return (
    <Menu>
      {ativos.length === 0 && <p className="px-3 py-3 text-[12px] text-faint">Ninguém na equipe ainda.</p>}
      {ativos.map((a) => (
        <ItemMenu key={a.id} icone={<AtSign size={14} />} onClick={() => onInserir(`@${a.name.split(' ')[0]} `)}>{a.name}</ItemMenu>
      ))}
    </Menu>
  );
}
