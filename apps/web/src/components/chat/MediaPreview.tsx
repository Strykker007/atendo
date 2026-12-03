'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Lock, Pencil, Redo2, Send, Trash2, Undo2, X } from 'lucide-react';
import { SECURE_MEDIA_DEFAULT_HOURS, SECURE_MEDIA_MIMES, SECURE_MEDIA_VALIDITY_HOURS, secureMediaValidityLabel } from '@atendo/shared';
import { useUI } from '@/lib/store';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';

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

export function MediaPreview({ file, onCancel, onConfirm, enviando }: {
  file: File;
  onCancel: () => void;
  onConfirm: (escolhido: Escolhido) => void;
  enviando?: boolean;
}) {
  const [caption, setCaption] = useState('');
  // foto protegida: a escolha de marcar fica lembrada; a validade começa sempre em 1 dia
  const protegidaLigada = useUI((s) => s.securePhotos);
  const setProtegida = useUI((s) => s.setSecurePhotos);
  const [validade, setValidade] = useState<number>(SECURE_MEDIA_DEFAULT_HOURS);
  const podeProteger = (SECURE_MEDIA_MIMES as readonly string[]).includes(file.type);
  const protegida = podeProteger && protegidaLigada;
  const secure = protegida ? { secureHours: validade } : {};
  // a legenda tem que estar com o teclado: o `autoFocus` sozinho perdia o foco quando o seletor de
  // arquivos do sistema fechava (o navegador devolve o foco a quem tinha antes) ou ao terminar de colar
  const legendaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const focar = () => legendaRef.current?.focus({ preventScroll: true });
    const t = setTimeout(focar, 50);
    window.addEventListener('focus', focar, { once: true });
    return () => { clearTimeout(t); window.removeEventListener('focus', focar); };
  }, []);
  const url = useObjectUrl(file);
  const ehImagem = file.type.startsWith('image/');
  const ehVideo = file.type.startsWith('video/');
  const ehAudio = file.type.startsWith('audio/');
  const ehPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  const [desenhando, setDesenhando] = useState(false);
  // saiu do desenho: volta para a legenda (o clique no lápis tinha levado o foco)
  useEffect(() => { if (!desenhando) legendaRef.current?.focus({ preventScroll: true }); }, [desenhando]);
  const [cor, setCor] = useState(CORES[0]);
  const [espessura, setEspessura] = useState(ESPESSURAS[1]);
  const traçosRef = useRef<Traço[]>([]);
  const desfeitosRef = useRef<Traço[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [temTraço, setTemTraço] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onCancel]);

  async function confirmar() {
    if (!ehImagem || !temTraço) return onConfirm({ file, caption, ...secure });
    const achatada = await achatar(imgRef.current!, traçosRef.current, file);
    onConfirm({ file: achatada, caption, ...secure });
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex flex-col" role="dialog" aria-modal>
      <div className="flex items-center gap-2 px-3 py-2 text-white/90">
        <button onClick={onCancel} className="p-1.5 hover:bg-white/10 rounded-lg" title="Cancelar (Esc)"><X size={20} /></button>
        <span className="text-sm truncate flex-1 min-w-0 ml-1">{file.name}</span>
        <span className="text-xs text-white/50 shrink-0">{(file.size / 1024).toFixed(0)} KB</span>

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
        {ehVideo && url && <video src={url} controls className="max-h-full max-w-full rounded-lg" />}
        {ehAudio && url && <audio src={url} controls className="w-full max-w-md" />}
        {/* PDF: o próprio leitor do navegador mostra as páginas, como a prévia do WhatsApp.
            Celular costuma não abrir PDF em iframe: lá fica o cartão abaixo (docs/08-frontend.md#prévia-antes-de-enviar-mídia) */}
        {ehPdf && url && (
          <div className="w-full max-w-3xl h-full py-2 flex flex-col gap-2">
            <iframe src={`${url}#toolbar=0&navpanes=0&view=FitH`} title={file.name} className="flex-1 min-h-0 w-full rounded-lg bg-white hidden sm:block" />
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

      {podeProteger && (
        <div className="bg-panel border-t border-line px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink cursor-pointer" title="A foto não vai pelo WhatsApp: o contato recebe um link que expira. Use para foto de remédio, receita ou documento.">
            <input type="checkbox" checked={protegida} onChange={(e) => setProtegida(e.target.checked)} className="accent-accent" />
            <Lock size={12} className={protegida ? 'text-accent' : 'text-faint'} /> Enviar como link protegido
          </label>
          {protegida && (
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
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void confirmar())}
          rows={1}
          placeholder="Legenda (opcional)"
          autoFocus
          className="flex-1 resize-none max-h-32 rounded-xl bg-field text-ink placeholder:text-faint px-3.5 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/40"
        />
        <Button onClick={() => void confirmar()} loading={enviando} className="w-9 h-9 rounded-full p-0" icon={<Send size={18} />} title="Enviar" />
      </div>
    </div>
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
