'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Lock, Music, Pencil, Plus, Redo2, Send, Trash2, Undo2, Video, X, Zap } from 'lucide-react';
import { SECURE_MEDIA_DEFAULT_HOURS, SECURE_MEDIA_MIMES, SECURE_MEDIA_VALIDITY_HOURS, secureMediaValidityLabel } from '@atendo/shared';
import { useUI } from '@/lib/store';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useConversationQuickReplies, type QuickReplyItem } from '@/lib/hooks';

/**
 * Prévia antes de enviar, como no WhatsApp: o arquivo escolhido aparece numa tela sobre o
 * chat, com a legenda ali mesmo. Antes, o arquivo subia direto e a pessoa só descobria que
 * escolheu o errado depois de enviar — e cancelar já era mensagem gasta.
 *
 * Em imagem dá para rabiscar e marcar. O desenho é achatado na própria imagem no momento de
 * enviar: o WhatsApp recebe um arquivo só, não imagem + camada.
 */

const CORES = ['#ef4444', '#eab308', '#22c55e', '#3b82f6', '#111827', '#ffffff'];
const ESPESSURAS = [3, 6, 12];

export interface Escolhido {
  file: File;
  caption: string;
  /** foto protegida (docs/foto-protegida.md): vai por link com esta validade, não como mídia no WhatsApp */
  secureHours?: number;
}

/** O WhatsApp aceita até 30 arquivos numa leva; acima disso o resto fica de fora, com aviso. */
export const MAX_ARQUIVOS = 30;

interface Item { id: string; file: File; caption: string }
const novoItem = (file: File): Item => ({ id: crypto.randomUUID(), file, caption: '' });
const podeProtegerArquivo = (f: File) => (SECURE_MEDIA_MIMES as readonly string[]).includes(f.type);

/**
 * Vários arquivos de uma vez, como no WhatsApp: miniaturas embaixo, cada um com a sua legenda
 * (e o seu rabisco, na imagem), "+" para juntar mais e o enviar manda todos, na ordem.
 * `onSend` envia **um**: se falhar, a prévia fica aberta com ele e os seguintes, legendas
 * preservadas; os que já foram saem da lista.
 */
export function MediaPreview({ files, onCancel, onSend, onDone, enviando, conversationId, onUsarEmResposta }: {
  files: File[];
  onCancel: () => void;
  /** "Usar numa resposta": o arquivo vai para a foto de um modelo que pede foto na hora */
  conversationId?: string;
  onUsarEmResposta?: (reply: QuickReplyItem, file: File) => void;
  onSend: (escolhido: Escolhido) => Promise<void>;
  onDone: () => void;
  enviando?: boolean;
}) {
  const [itens, setItens] = useState<Item[]>(() => files.slice(0, MAX_ARQUIVOS).map(novoItem));
  const [atualId, setAtualId] = useState(() => itens[0]?.id);
  const atual = itens.find((i) => i.id === atualId) ?? itens[0];
  const file = atual?.file;
  const [mandando, setMandando] = useState(false);
  useEffect(() => { if (files.length > MAX_ARQUIVOS) toast.warn(`Até ${MAX_ARQUIVOS} arquivos por vez: os ${files.length - MAX_ARQUIVOS} últimos ficaram de fora.`); }, [files.length]);

  // foto protegida: a escolha de marcar fica lembrada; a validade começa sempre em 1 dia. Vale para
  // os arquivos da leva que podem ir protegidos (foto); o resto vai normal.
  const protegidaLigada = useUI((s) => s.securePhotos);
  const setProtegida = useUI((s) => s.setSecurePhotos);
  const [validade, setValidade] = useState<number>(SECURE_MEDIA_DEFAULT_HOURS);
  const algumProtegivel = itens.some((i) => podeProtegerArquivo(i.file));
  const protegida = !!file && podeProtegerArquivo(file) && protegidaLigada;
  // a legenda tem que estar com o teclado: o `autoFocus` sozinho perdia o foco quando o seletor de
  // arquivos do sistema fechava (o navegador devolve o foco a quem tinha antes) ou ao terminar de colar
  const legendaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const focar = () => legendaRef.current?.focus({ preventScroll: true });
    const t = setTimeout(focar, 50);
    window.addEventListener('focus', focar, { once: true });
    return () => { clearTimeout(t); window.removeEventListener('focus', focar); };
  }, []);
  const url = useObjectUrl(file ?? null);
  const ehImagem = !!file?.type.startsWith('image/');
  const ehVideo = !!file?.type.startsWith('video/');
  const ehAudio = !!file?.type.startsWith('audio/');
  const ehPdf = !!file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name));

  const [desenhando, setDesenhando] = useState(false);
  // saiu do desenho: volta para a legenda (o clique no lápis tinha levado o foco)
  useEffect(() => { if (!desenhando) legendaRef.current?.focus({ preventScroll: true }); }, [desenhando]);
  const [cor, setCor] = useState(CORES[0]);
  const [espessura, setEspessura] = useState(ESPESSURAS[1]);
  const traçosRef = useRef<Traço[]>([]);
  const desfeitosRef = useRef<Traço[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  // só redesenha a barra (desfazer/refazer) quando o traço muda; o valor fica no ref
  const [, setTemTraço] = useState(false);
  const maisRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onCancel]);

  /** O rabisco da imagem aberta vira parte do arquivo (ao trocar de arquivo ou enviar). */
  async function gravarRabisco(): Promise<Item[]> {
    if (!atual || !ehImagem || !traçosRef.current.length || !imgRef.current) return itens;
    const achatada = await achatar(imgRef.current, traçosRef.current, atual.file);
    traçosRef.current = []; desfeitosRef.current = []; setTemTraço(false);
    const troca = (l: Item[]) => l.map((i) => (i.id === atual.id ? { ...i, file: achatada } : i));
    // funcional: arquivos juntados ao mesmo tempo (o "+") não podem sumir com a troca
    setItens(troca);
    return troca(itens);
  }

  async function escolher(id: string) {
    if (id === atual?.id) return;
    await gravarRabisco();
    setDesenhando(false);
    setAtualId(id);
    legendaRef.current?.focus({ preventScroll: true });
  }

  function adicionar(novos: File[]) {
    if (!novos.length) return;
    const vagas = MAX_ARQUIVOS - itens.length;
    if (novos.length > vagas) toast.warn(`Até ${MAX_ARQUIVOS} arquivos por vez${vagas > 0 ? `: entraram só ${vagas}` : ''}.`);
    const entram = novos.slice(0, Math.max(0, vagas)).map(novoItem);
    if (!entram.length) return;
    setItens((l) => [...l, ...entram]);
    void escolher(entram[0].id);
  }

  function remover(id: string) {
    const resto = itens.filter((i) => i.id !== id);
    if (!resto.length) return onCancel();
    if (id === atual?.id) { traçosRef.current = []; desfeitosRef.current = []; setTemTraço(false); setDesenhando(false); }
    setItens(resto);
    if (id === atual?.id) setAtualId(resto[Math.min(itens.findIndex((i) => i.id === id), resto.length - 1)].id);
  }

  /** Arrastou a foto e depois lembrou do modelo: o arquivo (com o rabisco) vai para o formulário. */
  async function usarEmResposta(r: QuickReplyItem) {
    const lista = await gravarRabisco();
    const it = lista.find((i) => i.id === atual?.id) ?? lista[0];
    if (it) onUsarEmResposta?.(r, it.file);
  }

  const setLegenda = (caption: string) => setItens((l) => l.map((i) => (i.id === atual?.id ? { ...i, caption } : i)));

  /** Envia todos, na ordem das miniaturas. Erro para no arquivo que falhou e mantém a prévia. */
  async function confirmar() {
    if (mandando) return;
    setMandando(true);
    let fila = await gravarRabisco();
    try {
      while (fila.length) {
        const [it] = fila;
        setAtualId(it.id);
        await onSend({ file: it.file, caption: it.caption, ...(podeProtegerArquivo(it.file) && protegidaLigada ? { secureHours: validade } : {}) });
        fila = fila.slice(1);
        setItens(fila);
      }
      onDone();
    } catch (err) {
      toast.err(err); // os que faltam continuam aqui, com as legendas
    } finally {
      setMandando(false);
    }
  }

  if (!atual || !file) return null;
  const varios = itens.length > 1;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex flex-col" role="dialog" aria-modal
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); adicionar(Array.from(e.dataTransfer.files)); }}>
      <div className="flex items-center gap-2 px-3 py-2 text-white/90">
        <button onClick={onCancel} className="p-1.5 hover:bg-white/10 rounded-lg" title="Cancelar (Esc)"><X size={20} /></button>
        <span className="text-sm truncate flex-1 min-w-0 ml-1">{file.name}</span>
        {varios && <span className="text-xs text-white/60 shrink-0 tnum">{itens.findIndex((i) => i.id === atual.id) + 1} de {itens.length}</span>}
        <span className="text-xs text-white/50 shrink-0">{(file.size / 1024).toFixed(0)} KB</span>
        {onUsarEmResposta && conversationId && !varios && !mandando && <UsarEmResposta conversationId={conversationId} onEscolher={(r) => void usarEmResposta(r)} />}

        {ehImagem && (
          <button
            onClick={() => setDesenhando((d) => !d)}
            title="Rabiscar e marcar"
            className={cn('p-1.5 rounded-lg', desenhando ? 'bg-white text-ink' : 'hover:bg-white/10')}
          >
            <Pencil size={18} />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 grid place-items-center px-4">
        {ehImagem && url && (
          <Tela
            key={atual.id}
            url={url}
            desenhando={desenhando}
            cor={cor}
            espessura={espessura}
            traçosRef={traçosRef}
            desfeitosRef={desfeitosRef}
            canvasRef={canvasRef}
            imgRef={imgRef}
            onMudou={() => setTemTraço(traçosRef.current.length > 0)}
          />
        )}
        {ehVideo && url && <video key={atual.id} src={url} controls className="max-h-full max-w-full rounded-lg" />}
        {ehAudio && url && <audio key={atual.id} src={url} controls className="w-full max-w-md" />}
        {/* PDF: o próprio leitor do navegador mostra as páginas, como a prévia do WhatsApp.
            Celular costuma não abrir PDF em iframe: lá fica o cartão abaixo (docs/08-frontend.md#prévia-antes-de-enviar-mídia) */}
        {ehPdf && url && (
          <div className="w-full max-w-3xl h-full py-2 flex flex-col gap-2">
            <iframe key={atual.id} src={`${url}#toolbar=0&navpanes=0&view=FitH`} title={file.name} className="flex-1 min-h-0 w-full rounded-lg bg-white hidden sm:block" />
            <CartaoDocumento file={file} />
          </div>
        )}
        {!ehImagem && !ehVideo && !ehAudio && !ehPdf && (
          <div className="w-full max-w-md"><CartaoDocumento file={file} /></div>
        )}
      </div>

      {/* a barra embrulha em telas estreitas: no celular ela estourava e o apagar saía da tela */}
      {ehImagem && desenhando && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 px-3 py-2">
          <div className="flex gap-1.5">
            {CORES.map((c) => (
              <button
                key={c}
                onClick={() => setCor(c)}
                style={{ background: c }}
                className={cn('w-6 h-6 rounded-full border-2', cor === c ? 'border-white scale-110' : 'border-white/30')}
                title="Cor do traço"
              >
                {cor === c && <Check size={12} className={c === '#ffffff' ? 'text-ink mx-auto' : 'text-white mx-auto'} />}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            {ESPESSURAS.map((e) => (
              <button key={e} onClick={() => setEspessura(e)} className={cn('w-7 h-7 rounded-lg grid place-items-center', espessura === e ? 'bg-white' : 'bg-white/15')} title="Espessura">
                <span className="rounded-full block" style={{ width: e, height: e, background: espessura === e ? '#111827' : '#fff' }} />
              </button>
            ))}
          </div>
          <button
            onClick={() => { const t = traçosRef.current.pop(); if (t) desfeitosRef.current.push(t); redesenhar(canvasRef.current, traçosRef.current); setTemTraço(traçosRef.current.length > 0); }}
            className="p-1.5 rounded-lg text-white hover:bg-white/10" title="Desfazer"
          ><Undo2 size={18} /></button>
          <button
            onClick={() => { const t = desfeitosRef.current.pop(); if (t) traçosRef.current.push(t); redesenhar(canvasRef.current, traçosRef.current); setTemTraço(traçosRef.current.length > 0); }}
            className="p-1.5 rounded-lg text-white hover:bg-white/10" title="Refazer"
          ><Redo2 size={18} /></button>
          <button
            onClick={() => { desfeitosRef.current = [...traçosRef.current].reverse(); traçosRef.current = []; redesenhar(canvasRef.current, []); setTemTraço(false); }}
            className="p-1.5 rounded-lg text-white hover:bg-white/10" title="Apagar tudo"
          ><Trash2 size={18} /></button>
        </div>
      )}

      {algumProtegivel && (
        <div className="bg-panel border-t border-line px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink cursor-pointer" title="A foto não vai pelo WhatsApp: o contato recebe um link que expira. Use para foto de remédio, receita ou documento.">
            <input type="checkbox" checked={protegidaLigada} onChange={(e) => setProtegida(e.target.checked)} className="accent-accent" />
            <Lock size={12} className={protegidaLigada ? 'text-accent' : 'text-faint'} /> Enviar {varios ? 'as fotos' : ''} como link protegido
          </label>
          {protegidaLigada && (
            <label className="inline-flex items-center gap-1 text-xs text-muted">
              válido por
              <select value={validade} onChange={(e) => setValidade(Number(e.target.value))} className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-xs text-ink">
                {[...SECURE_MEDIA_VALIDITY_HOURS].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{secureMediaValidityLabel(h)}</option>)}
              </select>
            </label>
          )}
          {protegida && <span className="text-[11px] text-faint">a legenda aparece só na página do link</span>}
        </div>
      )}

      <div className="bg-panel border-t border-line px-2.5 py-2 flex items-end gap-2">
        <textarea
          ref={legendaRef}
          value={atual.caption}
          onChange={(e) => setLegenda(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void confirmar())}
          rows={1}
          placeholder={varios ? 'Legenda deste arquivo (opcional)' : 'Legenda (opcional)'}
          autoFocus
          className="flex-1 resize-none max-h-32 rounded-xl bg-field text-ink placeholder:text-faint px-3.5 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/40"
        />
        <span className="relative shrink-0">
          <Button onClick={() => void confirmar()} loading={enviando || mandando} className="w-9 h-9 rounded-full p-0" icon={<Send size={18} />} title={varios ? `Enviar os ${itens.length}` : 'Enviar'} />
          {varios && <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-ink text-panel text-[10px] font-bold grid place-items-center tnum pointer-events-none">{itens.length}</span>}
        </span>
      </div>

      {/* miniaturas: escolher, tirar e juntar mais (como no WhatsApp) */}
      <div className="bg-panel px-2.5 pb-2 flex items-center gap-1.5 overflow-x-auto">
        {itens.map((i) => (
          <Miniatura key={i.id} file={i.file} ativa={i.id === atual.id} legenda={!!i.caption.trim()}
            onClick={() => void escolher(i.id)} onRemover={mandando ? undefined : () => remover(i.id)} />
        ))}
        {!mandando && itens.length < MAX_ARQUIVOS && (
          <button type="button" onClick={() => maisRef.current?.click()} title="Adicionar arquivos"
            className="w-12 h-12 shrink-0 rounded-lg border-2 border-dashed border-line text-muted hover:text-ink hover:border-accent grid place-items-center">
            <Plus size={20} />
          </button>
        )}
        <input ref={maisRef} type="file" multiple hidden onChange={(e) => { adicionar(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
      </div>
    </div>
  );
}

/** Miniatura da leva: foto/vídeo em quadradinho, o resto com o ícone e a extensão. */
function Miniatura({ file, ativa, legenda, onClick, onRemover }: { file: File; ativa: boolean; legenda: boolean; onClick: () => void; onRemover?: () => void }) {
  const ehImagem = file.type.startsWith('image/');
  const url = useObjectUrl(ehImagem ? file : null);
  const ext = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? '').toUpperCase();
  return (
    <span className="relative group shrink-0">
      <button type="button" onClick={onClick} title={file.name}
        className={cn('w-12 h-12 rounded-lg overflow-hidden grid place-items-center bg-field border-2', ativa ? 'border-accent' : 'border-transparent hover:border-line')}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {ehImagem && url ? <img src={url} alt="" className="w-full h-full object-cover" />
          : file.type.startsWith('video/') ? <Video size={18} className="text-muted" />
          : file.type.startsWith('audio/') ? <Music size={18} className="text-muted" />
          : <span className="grid place-items-center"><FileText size={18} className="text-muted" /><span className="text-[8px] font-bold text-muted leading-none">{ext}</span></span>}
      </button>
      {legenda && <span className="absolute bottom-0.5 left-0.5 w-2 h-2 rounded-full bg-accent ring-1 ring-panel" title="Com legenda" />}
      {onRemover && (
        <button type="button" onClick={onRemover} title="Tirar da leva" aria-label={`Tirar ${file.name}`}
          className={cn('absolute -top-1 -right-1 w-4 h-4 rounded-full bg-ink text-panel grid place-items-center', ativa ? 'flex' : 'hidden group-hover:grid')}>
          <X size={10} />
        </button>
      )}
    </span>
  );
}

/** Como o documento chega no WhatsApp: ícone com a extensão, nome e tamanho. */
function CartaoDocumento({ file }: { file: File }) {
  const ext = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? 'arquivo').toUpperCase();
  return (
    <div className="flex items-center gap-3 rounded-xl bg-white/10 px-3.5 py-3 text-white">
      <span className="relative shrink-0">
        <FileText size={36} className="text-white/80" />
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded bg-danger px-1 text-[9px] font-bold leading-tight">{ext}</span>
      </span>
      <div className="min-w-0">
        <div className="text-sm font-medium truncate">{file.name}</div>
        <div className="text-xs text-white/60">{ext} · {tamanho(file.size)} · o contato recebe como documento</div>
      </div>
    </div>
  );
}

function tamanho(b: number) {
  return b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

// ---------------------------------------------------------------------------

interface Traço { cor: string; espessura: number; pontos: { x: number; y: number }[] }

/** Imagem + camada de desenho. Os pontos ficam em 0..1 para o traço não escorregar quando a
 *  tela muda de tamanho, e para o achatamento valer na resolução original da imagem. */
function Tela({ url, desenhando, cor, espessura, traçosRef, desfeitosRef, canvasRef, imgRef, onMudou }: {
  url: string;
  desenhando: boolean;
  cor: string;
  espessura: number;
  traçosRef: React.MutableRefObject<Traço[]>;
  desfeitosRef: React.MutableRefObject<Traço[]>;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  imgRef: React.MutableRefObject<HTMLImageElement | null>;
  onMudou: () => void;
}) {
  const caixaRef = useRef<HTMLDivElement | null>(null);
  const traçando = useRef<Traço | null>(null);

  function ajustar() {
    const c = canvasRef.current, img = imgRef.current;
    if (!c || !img) return;
    c.width = img.clientWidth;
    c.height = img.clientHeight;
    redesenhar(c, traçosRef.current);
  }

  useEffect(() => {
    window.addEventListener('resize', ajustar);
    return () => window.removeEventListener('resize', ajustar);
  });

  const ponto = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  return (
    <div ref={caixaRef} className="relative max-h-full">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={imgRef} src={url} alt="" onLoad={ajustar} className="max-h-[70vh] max-w-full rounded-lg block" />
      <canvas
        ref={canvasRef}
        className={cn('absolute inset-0 rounded-lg', desenhando ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
        onPointerDown={(e) => {
          if (!desenhando) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          traçando.current = { cor, espessura, pontos: [ponto(e)] };
          desfeitosRef.current = []; // desenhar novo invalida o que estava para refazer
        }}
        onPointerMove={(e) => {
          if (!traçando.current) return;
          traçando.current.pontos.push(ponto(e));
          redesenhar(canvasRef.current, [...traçosRef.current, traçando.current]);
        }}
        onPointerUp={() => {
          if (!traçando.current) return;
          traçosRef.current.push(traçando.current);
          traçando.current = null;
          onMudou();
        }}
      />
    </div>
  );
}

function redesenhar(c: HTMLCanvasElement | null, traços: Traço[]) {
  const ctx = c?.getContext('2d');
  if (!c || !ctx) return;
  ctx.clearRect(0, 0, c.width, c.height);
  desenharEm(ctx, traços, c.width, c.height);
}

function desenharEm(ctx: CanvasRenderingContext2D, traços: Traço[], w: number, h: number) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const t of traços) {
    if (!t.pontos.length) continue;
    ctx.strokeStyle = t.cor;
    // a espessura acompanha a escala: um traço fino na tela não pode sair grosso no arquivo
    ctx.lineWidth = t.espessura * (w / 600);
    ctx.beginPath();
    t.pontos.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
    ctx.stroke();
  }
}

/** Grava o desenho dentro da imagem, na resolução original, e devolve um arquivo novo. */
async function achatar(img: HTMLImageElement, traços: Traço[], original: File): Promise<File> {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  desenharEm(ctx, traços, c.width, c.height);

  // PNG preserva o traço sem borrar; JPEG economizaria, mas marcação fina vira sujeira
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) return original;
  return new File([blob], original.name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' });
}

function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

/**
 * Modelos que pedem foto na hora (docs/respostas-rapidas.md#campos-para-preencher): escolher um
 * fecha a prévia e abre o formulário dele com este arquivo já na foto. Sem nenhum, nem aparece.
 */
function UsarEmResposta({ conversationId, onEscolher }: { conversationId: string; onEscolher: (r: QuickReplyItem) => void }) {
  const folders = useConversationQuickReplies(conversationId);
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  const modelos = (folders.data ?? []).flatMap((f) => f.replies.filter((r) => r.askMedia).map((r) => ({ ...r, pasta: f.name })));
  if (!modelos.length) return null;
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setAberto((v) => !v)} title="Mandar esta foto dentro de uma resposta rápida que pede foto"
        className={cn('inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium', aberto ? 'bg-white text-ink' : 'hover:bg-white/10')}>
        <Zap size={15} /> Usar numa resposta
      </button>
      {aberto && (
        <ul className="absolute right-0 top-full mt-1 z-10 w-72 max-h-80 overflow-y-auto rounded-xl border border-line bg-panel py-1 shadow-xl text-[13px] text-ink">
          {modelos.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => { setAberto(false); onEscolher(r); }} className="w-full text-left px-3 py-1.5 hover:bg-field">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="block truncate text-[11px] text-faint">{r.pasta}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
