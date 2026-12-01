'use client';
import { useEffect, useRef, useState } from 'react';
import { useWidget } from '@/lib/internal-chat-store';
import { askNotification, canAskNotification } from '@/lib/browser-notification';
import { ArrowLeft, BellRing, ChevronDown, ChevronUp, Headset, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useInternalChats, useInternalUsers, useMe, useSupportChats, useStaffChats, useStaffUsers, type ChatScope, type InternalUser } from '@/lib/hooks';
import { clamp, iniciais, outroDaDireta } from './internal-chat-utils';
import { Home, OwnerHome, TeamAndStaffHome } from './InternalChatHome';
import { ChatView } from './InternalChatView';

const W = 340;

const H = 480;

/** distância mínima da borda da tela */
const M = 12;

const BOLHA = 56;

const BARRA = 42;

/** abaixo disto é clique, não arrasto (trackpad sempre mexe um pouco ao clicar) */
const LIMIAR = 5;

/** Tamanho da janela, atualizado ao redimensionar: o widget nunca fica fora da tela. */
function useViewport() {
  const [vp, setVp] = useState(() => (typeof window === 'undefined' ? { w: 1280, h: 800 } : { w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const f = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    f();
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return vp;
}

/**
 * Chat interno da equipe (docs/chat-interno.md): widget flutuante montado no shell, então
 * continua aberto (e na mesma conversa) ao trocar de página. Arrasta pelo cabeçalho ou pelo
 * botão redondo e, ao soltar, gruda na lateral mais próxima na altura em que foi solto. A janela
 * aberta é sempre encaixada inteira na tela: abre para cima quando o botão está na metade de
 * baixo e para baixo na metade de cima.
 *
 * Dois modos: a equipe do cliente vê só as conversas internas dela (o canal **Suporte** saiu do
 * widget do cliente em 19/10/2026); o dono do sistema (logado como ele mesmo) vê os canais de suporte de todos os clientes
 * (docs/chat-interno.md#suporte). "Entrando como" um cliente, o dono vê só o canal de suporte
 * daquele cliente — já aberto — e responde como Suporte.
 */
export function InternalChatWidget() {
  const me = useMe();
  const ehDono = me.data?.role === 'super_admin' && !me.data.impersonatorId;
  const ehEquipe = !!me.data?.tenantId && me.data.role !== 'super_admin' && !me.data.impersonatorId;
  /** dono "entrando como": usa as rotas do cliente, que devolvem só o canal de suporte */
  // parceiro dentro do cliente (docs/37-vogopartners.md) não fala pelo canal de suporte
  const entrandoComo = !!me.data?.tenantId && !!me.data.impersonatorId && !me.data.partnerId;
  const habilitado = ehDono || ehEquipe || entrandoComo;
  /** dono por marcação, na empresa dele: chat da equipe dele + Equipe do suporte (docs/donos-do-sistema.md) */
  const donoMarcado = ehEquipe && !!me.data?.systemOwner;
  const scope: ChatScope = ehDono ? 'support' : 'team';
  const titulo = ehDono ? 'Suporte aos clientes' : entrandoComo ? 'Suporte a este cliente' : 'Chat da equipe';
  const { open, minimized, side, y, chatId: chatSalvo, set } = useWidget();
  const chatsEquipe = useInternalChats(ehEquipe || entrandoComo);
  // `all` = todo canal com mensagem: é onde a conversa aberta é encontrada (as abas da fila são recortes)
  const chatsSuporte = useSupportChats('all', ehDono);
  const chats = ehDono ? chatsSuporte : chatsEquipe;
  // equipe do cliente: o widget é só comunicação interna — o canal Suporte não aparece (a API
  // ainda o devolve; "entrando como" o dono usa a mesma rota para abrir esse canal)
  const listaChats = ehEquipe ? chatsEquipe.data?.filter((c) => !c.isSupport) : chats.data;
  // dono: também a equipe do suporte (colegas super_admin) — docs/chat-interno.md#equipe-do-suporte
  const chatsStaff = useStaffChats(ehDono || donoMarcado);
  const naoLidas = [...(listaChats ?? []), ...(ehDono || donoMarcado ? chatsStaff.data ?? [] : [])].reduce((a, c) => a + (c.unread ?? 0), 0);
  useUnreadTitle(naoLidas);
  const [podePedir, setPodePedir] = useState(false);
  useEffect(() => { setPodePedir(canAskNotification()); }, []);
  const equipe = useInternalUsers(ehEquipe);
  const colegas = useStaffUsers(ehDono);
  // entrando como: a única conversa é o canal de suporte do cliente, aberto direto
  const chatId = entrandoComo ? chatsEquipe.data?.find((c) => c.isSupport)?.id ?? null : chatSalvo;
  const online = ((ehDono ? colegas.data : equipe.data) ?? []).filter((u) => u.online);
  const onlineIds = new Set(online.map((u) => u.id));
  const vp = useViewport();

  // tamanho do que está na tela: botão, barra minimizada ou janela (limitada ao tamanho da tela)
  const w = !open ? BOLHA : Math.min(W, vp.w - 2 * M);
  const h = !open ? BOLHA : minimized ? BARRA : Math.min(H, vp.h - 2 * M);
  // posição encaixada: lateral escolhida + altura da âncora, sempre dentro da tela
  const ancora = clamp(y ?? vp.h - M - BOLHA / 2, M + BOLHA / 2, vp.h - M - BOLHA / 2);
  const naMetadeDeBaixo = ancora > vp.h / 2;
  const encaixe = {
    left: side === 'left' ? M : vp.w - w - M,
    top: clamp(naMetadeDeBaixo ? ancora + BOLHA / 2 - h : ancora - BOLHA / 2, M, vp.h - h - M),
  };

  // arrasto: posição livre enquanto segura; ao soltar, trava na lateral mais próxima
  const [livre, setLivre] = useState<{ left: number; top: number } | null>(null);
  const arrasto = useRef<{ dx: number; dy: number; x0: number; y0: number; moveu: boolean } | null>(null);
  function iniciarArrasto(e: React.PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-drag]')) return;
    arrasto.current = { dx: e.clientX - encaixe.left, dy: e.clientY - encaixe.top, x0: e.clientX, y0: e.clientY, moveu: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function mover(e: React.PointerEvent) {
    const a = arrasto.current;
    if (!a) return;
    if (!a.moveu && Math.hypot(e.clientX - a.x0, e.clientY - a.y0) < LIMIAR) return;
    a.moveu = true;
    setLivre({ left: clamp(e.clientX - a.dx, M, vp.w - w - M), top: clamp(e.clientY - a.dy, M, vp.h - h - M) });
  }
  /** Solta: devolve se foi arrasto (true) ou clique (false). */
  function soltar() {
    const a = arrasto.current;
    arrasto.current = null;
    if (!a?.moveu || !livre) { setLivre(null); return false; }
    const centroY = livre.top + h / 2;
    set({
      side: livre.left + w / 2 < vp.w / 2 ? 'left' : 'right',
      // a âncora fica na borda do widget voltada para o lado da tela onde ele foi solto
      y: centroY > vp.h / 2 ? livre.top + h - BOLHA / 2 : livre.top + BOLHA / 2,
    });
    setLivre(null);
    return true;
  }
  const cancelar = () => { arrasto.current = null; setLivre(null); };

  if (!habilitado) return null;
  const pos = livre ?? encaixe;
  // anima só o encaixe; durante o arrasto acompanha o ponteiro sem atraso
  const estilo: React.CSSProperties = { left: pos.left, top: pos.top, transition: livre ? 'none' : 'left .2s ease, top .2s ease' };

  if (!open) {
    return (
      <div className="fixed z-[65] touch-none" style={estilo}>
        <Launcher
          titulo={titulo}
          dono={ehDono || entrandoComo}
          naoLidas={naoLidas}
          online={online}
          side={side}
          arrastando={!!livre}
          onPointerDown={iniciarArrasto}
          onPointerMove={mover}
          onPointerUp={() => { if (!soltar()) set({ open: true, minimized: false }); }}
          onPointerCancel={cancelar}
          onOpen={() => set({ open: true, minimized: false })}
        />
      </div>
    );
  }

  const aberta = listaChats?.find((c) => c.id === chatId) ?? (ehDono || donoMarcado ? chatsStaff.data?.find((c) => c.id === chatId) : null) ?? null;
  const voltar = entrandoComo ? null : () => set({ chatId: null });
  return (
    <div className="fixed z-[65] flex flex-col rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden" style={{ ...estilo, width: w, height: h }} role="dialog" aria-label="Chat interno">
      <div
        className={cn('flex items-center gap-2 px-3 bg-gradient-to-br from-accent to-accent-hover text-white select-none touch-none shrink-0 shadow-[inset_0_-1px_0_rgb(0_0_0/0.08)]', livre ? 'cursor-grabbing' : 'cursor-grab')}
        style={{ height: BARRA }}
        onPointerDown={iniciarArrasto}
        onPointerMove={mover}
        onPointerUp={() => {
          // clique (sem arrastar) em qualquer ponto da barra minimizada reabre; os botões dela
          // (`data-no-drag`) não iniciam o gesto, então não caem aqui
          const naBarra = !!arrasto.current;
          if (!soltar() && naBarra && minimized) set({ minimized: false });
        }}
        onPointerCancel={cancelar}
        title={minimized ? 'Clique para abrir (arraste para mudar de lado)' : undefined}
      >
        {aberta && !minimized && voltar && (
          <button data-no-drag type="button" onClick={voltar} className="p-1 rounded hover:bg-white/10" aria-label="Voltar"><ArrowLeft size={15} /></button>
        )}
        <ChatGlyph size={18} className="shrink-0" />
        <span className="flex-1 min-w-0 leading-tight">
          <span className="block truncate text-sm font-semibold">{aberta && !minimized ? aberta.name : titulo}</span>
          {aberta && !minimized && outroDaDireta(aberta, me.data?.id) && (
            <span className="block text-[10.5px] font-medium text-white/80">
              {onlineIds.has(outroDaDireta(aberta, me.data?.id)!) ? '● online agora' : 'offline'}
            </span>
          )}
        </span>
        {naoLidas > 0 && minimized && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-[10px] font-bold grid place-items-center tnum">{naoLidas}</span>}
        <button data-no-drag type="button" onClick={() => set({ minimized: !minimized })} className="p-1 rounded hover:bg-white/10" aria-label={minimized ? 'Expandir' : 'Minimizar'}>
          {minimized ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
        <button data-no-drag type="button" onClick={() => set({ open: false })} className="p-1 rounded hover:bg-white/10" aria-label="Fechar"><X size={15} /></button>
      </div>
      {!minimized && podePedir && (
        <div className="flex items-center gap-2 border-b border-line bg-accent-soft px-3 py-1.5 text-[12px] text-accent-ink">
          <BellRing size={13} className="shrink-0" />
          <span className="flex-1">Receber aviso da equipe mesmo com o painel em segundo plano</span>
          <button type="button" onClick={() => { void askNotification().then(() => setPodePedir(false)); }} className="font-semibold underline">Ativar</button>
          <button type="button" onClick={() => setPodePedir(false)} aria-label="Agora não" className="opacity-70 hover:opacity-100"><X size={12} /></button>
        </div>
      )}
      {!minimized && (aberta
        ? <ChatView chat={aberta} meId={me.data!.id} scope={aberta.isStaff ? 'staff' : entrandoComo ? 'support' : scope} api={aberta.isStaff ? 'staff' : entrandoComo ? 'team' : scope} onLeave={() => set({ chatId: null })} />
        : ehDono
          ? <OwnerHome staff={chatsStaff.data ?? []} onOpen={(id) => set({ chatId: id })} />
          : donoMarcado
            ? <TeamAndStaffHome chats={listaChats ?? []} staff={chatsStaff.data ?? []} loading={chats.isLoading} onOpen={(id) => set({ chatId: id })} />
            : <Home chats={listaChats ?? []} loading={chats.isLoading} onOpen={(id) => set({ chatId: id })} />)}
    </div>
  );
}

/**
 * Desenho do chat da equipe: dois balões sobrepostos — o de trás vazado, o da frente cheio com
 * os três pontos de "digitando" (animados quando há mensagem nova). Feito à mão em SVG para ter
 * identidade própria, em vez do ícone genérico da biblioteca.
 */
function ChatGlyph({ size = 26, className, vivo = false }: { size?: number; className?: string; vivo?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <path d="M13 7.5V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-.5v3.2a.6.6 0 0 1-1 .45L20.8 17" stroke="currentColor" strokeOpacity=".75" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 10.5h13a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6.6l-4.6 3.7a.6.6 0 0 1-1-.47V24.5H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3z" fill="currentColor" />
      {[8.6, 12.5, 16.4].map((cx, i) => (
        <circle key={cx} cx={cx} cy="17.5" r="1.45" className={cn('fill-accent', vivo && 'typing-dot')} style={vivo ? { animationDelay: `${i * 0.15}s`, transformBox: 'fill-box', transformOrigin: 'center' } : undefined} />
      ))}
    </svg>
  );
}

const MAX_ROSTOS = 3;

/**
 * Botão do chat fechado. Squircle com degradê da cor da marca, brilho interno e sombra colorida;
 * selo de não lidas com pulso; ponto verde quando há colega online. Ao passar o mouse, uma
 * etiqueta desliza para dentro da tela com quem está online agora (rostos sobrepostos).
 */
function Launcher({ titulo, dono, naoLidas, online, side, arrastando, onOpen, ...ponteiro }: {
  titulo: string;
  /** dono do sistema: a etiqueta fala de clientes, não de colegas online */
  dono: boolean;
  naoLidas: number;
  online: InternalUser[];
  side: 'left' | 'right';
  arrastando: boolean;
  onOpen: () => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}) {
  const rostos = online.slice(0, MAX_ROSTOS);
  return (
    <div className="group relative">
      <button
        type="button"
        {...ponteiro}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
        className={cn(
          'relative grid place-items-center w-14 h-14 rounded-[20px] text-white',
          'bg-gradient-to-br from-accent to-accent-hover',
          'shadow-[0_10px_28px_-6px_color-mix(in_srgb,var(--accent)_55%,transparent),inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-2px_0_rgb(0_0_0/0.12)]',
          'ring-1 ring-white/10 transition-transform duration-200 ease-out motion-reduce:transition-none',
          arrastando ? 'cursor-grabbing scale-105 rotate-3' : 'cursor-pointer hover:-translate-y-0.5 hover:scale-[1.04] active:scale-95',
        )}
        title={`${titulo} (arraste para mudar de lado)`}
        aria-label={`Abrir ${titulo.toLowerCase()}${naoLidas ? ` — ${naoLidas} não lida(s)` : ''}`}
      >
        {/* brilho de vidro na metade de cima */}
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[20px] bg-[radial-gradient(120%_85%_at_25%_0%,rgb(255_255_255/0.38),transparent_58%)]" />
        {dono
          ? <Headset size={26} strokeWidth={2.2} className="relative drop-shadow-[0_1px_1px_rgb(0_0_0/0.2)]" />
          : <ChatGlyph size={34} vivo={naoLidas > 0} className="relative drop-shadow-[0_1px_1px_rgb(0_0_0/0.2)]" />}

        {naoLidas > 0 && (
          <span className="absolute -top-1.5 -right-1.5">
            <span aria-hidden className="absolute inset-0 rounded-full bg-danger opacity-60 animate-ping motion-reduce:animate-none" />
            <span className="relative grid place-items-center min-w-[22px] h-[22px] px-1 rounded-full bg-danger text-white text-[11px] font-bold tnum ring-2 ring-panel shadow">{naoLidas > 99 ? '99+' : naoLidas}</span>
          </span>
        )}
        {online.length > 0 && (
          <span aria-hidden className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-ok ring-2 ring-panel" />
        )}
      </button>

      {/* etiqueta do hover: sai para o lado de dentro da tela */}
      {!arrastando && (
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-2xl border border-line bg-panel/95 backdrop-blur px-3 py-2 shadow-xl',
            'opacity-0 transition-all duration-200 group-hover:opacity-100 motion-reduce:transition-none',
            side === 'right' ? 'right-full mr-3 translate-x-2 group-hover:translate-x-0' : 'left-full ml-3 -translate-x-2 group-hover:translate-x-0',
          )}
        >
          <div className="flex items-center gap-2.5">
            {rostos.length > 0 && (
              <div className="flex -space-x-2">
                {rostos.map((u) => (
                  <span key={u.id} className="w-7 h-7 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[10px] font-bold ring-2 ring-panel">{iniciais(u.name)}</span>
                ))}
                {online.length > MAX_ROSTOS && <span className="w-7 h-7 rounded-full bg-field text-muted grid place-items-center text-[10px] font-bold ring-2 ring-panel">+{online.length - MAX_ROSTOS}</span>}
              </div>
            )}
            <div className="leading-tight">
              <p className="text-[13px] font-semibold text-ink">{titulo}</p>
              <p className="text-[11.5px] text-muted">
                {dono ? (naoLidas ? '' : 'Nenhuma mensagem nova') : online.length ? <><span className="inline-block w-1.5 h-1.5 rounded-full bg-ok mr-1 align-middle" />{online.length} online agora</> : 'Ninguém online agora'}
                {naoLidas > 0 && <span className="text-danger font-semibold">{dono ? '' : ' · '}{naoLidas} nova{naoLidas > 1 ? 's' : ''}</span>}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const TITLE_RE = /^\(\d+\+?\) 💬 /;

/**
 * "(3) 💬 Atendo" no título da aba enquanto houver mensagem da equipe não lida — dá para ver de
 * outra aba/janela. A navegação do Next troca o título; o observer recoloca o contador.
 */
function useUnreadTitle(n: number) {
  useEffect(() => {
    const aplicar = () => {
      const base = document.title.replace(TITLE_RE, '');
      const novo = n > 0 ? `(${n > 99 ? '99+' : n}) 💬 ${base}` : base;
      if (document.title !== novo) document.title = novo;
    };
    aplicar();
    const el = document.querySelector('title');
    const obs = el ? new MutationObserver(aplicar) : null;
    if (el && obs) obs.observe(el, { childList: true, characterData: true, subtree: true });
    return () => { obs?.disconnect(); document.title = document.title.replace(TITLE_RE, ''); };
  }, [n]);
}
