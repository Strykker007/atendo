'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ClipboardList, History, Loader2, Paperclip, Search, Send, X, Zap } from 'lucide-react';
import {
  attributeVarKey, fillReplyFields, replyNeedsForm, firstName, initialReplyValues, lastName, missingReplyFields,
  type ReplyField, type ReplyFieldValues,
} from '@atendo/shared';
import { inputCls } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { formatPhone } from '@/components/ui/PhoneInput';
import { cn } from '@/lib/utils';
import {
  mediaTypeOf, uploadFile, useContactAttributes, useContactsList, useConversation, useMe, useRecordReplyUse, useReplyUses,
  type QuickReplyItem, type Upload,
} from '@/lib/hooks';
import { QUICK_REPLY_EVENT, type QuickReplyEventDetail } from './quick-reply-event';

/** Dados da ficha usados nos atalhos: os fixos do contato + os campos livres (pela chave). */
type Ficha = { id: string; label: string; fixed: Record<string, string | null | undefined> };

const fichaDe = (c: { id: string; name: string | null; phone: string; email?: string | null; address?: string | null; note1?: string | null; note2?: string | null }): Ficha => ({
  id: c.id,
  label: c.name?.trim() || formatPhone(c.phone),
  fixed: { name: c.name, first_name: firstName(c.name), last_name: lastName(c.name), phone: c.phone ? formatPhone(c.phone) : null, email: c.email, address: c.address, note1: c.note1, note2: c.note2 },
});

/** Selo do modelo com campos: quem clica sabe que abre um formulário (e se pede foto). */
export function FormBadge({ r }: { r: QuickReplyItem }) {
  if (!replyNeedsForm(r)) return null;
  const n = r.fields?.length ?? 0;
  return (
    <span className="ml-auto shrink-0 inline-flex items-center gap-1 rounded bg-accent-soft px-1 text-[10.5px] font-semibold text-accent-ink" title={`Abre um formulário${n ? ` com ${n} campo(s)` : ''}${r.askMedia ? ' e pede foto' : ''}`}>
      {n > 0 && <><ClipboardList size={10} />{n}</>}
      {r.askMedia && <Camera size={10} />}
    </span>
  );
}

const dataBR = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v);


/**
 * Pedido de formulário: painel, atalho `/`, menu ⚡ e a prévia de imagem ("Usar numa resposta",
 * com o arquivo já escolhido) disparam; o chat aberto (`useQuickReplyFill`) mostra.
 */
const FILL_EVENT = 'atendo:quick-reply-fill';
type FillDetail = { reply: QuickReplyItem; file?: File };
export const openQuickReplyForm = (reply: QuickReplyItem, file?: File) =>
  window.dispatchEvent(new CustomEvent<FillDetail>(FILL_EVENT, { detail: { reply, file } }));

/** Arquivo para a foto do formulário; `n` muda a cada arquivo novo (mesmo nome de novo). */
type Arquivo = { file: File; n: number };

/**
 * Estado do formulário no chat. Mora no ChatPane (não no atalho `/`, que some ao escolher).
 * Trocar de conversa fecha: o modelo era para a conversa anterior. `soltar` = arquivo arrastado
 * para o chat com o formulário aberto pedindo foto: vai para a foto, não para a prévia de mídia.
 */
export function useQuickReplyFill(conversationId: string | null | undefined) {
  const [estado, setEstado] = useState<{ reply: QuickReplyItem; arquivo?: Arquivo } | null>(null);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<FillDetail>).detail;
      setEstado({ reply: d.reply, ...(d.file && { arquivo: { file: d.file, n: Date.now() } }) });
    };
    window.addEventListener(FILL_EVENT, h);
    return () => window.removeEventListener(FILL_EVENT, h);
  }, []);
  useEffect(() => setEstado(null), [conversationId]);
  return {
    aberto: estado?.reply ?? null,
    arquivo: estado?.arquivo,
    fechar: () => setEstado(null),
    /** true se o arquivo foi para a foto do formulário */
    soltar: (file: File) => {
      if (!estado?.reply.askMedia) return false;
      setEstado({ ...estado, arquivo: { file, n: Date.now() } });
      return true;
    },
  };
}

/** Prévia da mensagem montada, desenhada na própria conversa (`QuickReplyGhost`). */
const PREVIEW_EVENT = 'atendo:quick-reply-preview';
type Previa = { text: string; media?: Upload; subindo?: boolean } | null;

/**
 * Bolha tracejada no fim da conversa com o que vai sair: a prévia fica onde a mensagem vai
 * aparecer, sem janela por cima do chat. Some ao enviar ou fechar.
 */
export function QuickReplyGhost() {
  const [p, setP] = useState<Previa>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: Event) => setP((e as CustomEvent<Previa>).detail);
    window.addEventListener(PREVIEW_EVENT, h);
    return () => window.removeEventListener(PREVIEW_EVENT, h);
  }, []);
  const visivel = !!p;
  // ao aparecer, leva a conversa até ela (é ali que a mensagem vai entrar)
  useEffect(() => { if (visivel) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [visivel]);
  if (!p) return null;
  return (
    <div ref={ref} className="flex flex-col items-end gap-0.5 pt-1">
      <span className="text-[10.5px] font-medium text-faint">Prévia · ainda não enviada</span>
      <div className="max-w-[72%] px-2.5 py-1.5 text-[13px] bub-out text-chat-out-ink rounded-2xl rounded-br-md opacity-80 outline-dashed outline-2 outline-offset-2 outline-accent/50">
        {p.subindo && <div className="mb-1.5 flex items-center gap-1.5 text-[12px] opacity-80"><Loader2 size={13} className="animate-spin" /> enviando a foto…</div>}
        {p.media && (p.media.mimeType.startsWith('image/')
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={p.media.url} alt="" className="mb-1.5 max-h-48 rounded-lg object-cover" />
          : <div className="mb-1.5 flex items-center gap-1.5 opacity-80"><Paperclip size={13} />{p.media.fileName}</div>)}
        <p className="whitespace-pre-wrap break-words">{p.text || <span className="opacity-60">(sem texto)</span>}</p>
      </div>
    </div>
  );
}

/**
 * Formulário de um modelo de resposta (docs/respostas-rapidas.md#campos-para-preencher), numa
 * faixa no lugar do campo de digitação — o chat continua à vista e a prévia aparece nele.
 *
 * Os campos começam vazios: a ficha só aparece como ATALHO ao lado de cada um (`⤷ 302`) e em
 * "Preencher da ficha" — quem envia decide o que aproveitar. "Ficha de" começa no contato da
 * conversa e pode ser trocada: mandar a notificação do 302 para o subsíndico usa a ficha do
 * morador, não a de quem recebe. Enviar segue pelo caminho de sempre (evento da resposta rápida);
 * o envio fica registrado para "Usar um envio anterior".
 */
export function QuickReplyFillDock({ reply, conversationId, arquivo, onClose }: { reply: QuickReplyItem; conversationId: string; arquivo?: Arquivo; onClose: () => void }) {
  const fields: ReplyField[] = useMemo(() => reply.fields ?? [], [reply.fields]);
  const conv = useConversation(conversationId).data;
  const me = useMe();
  const registrar = useRecordReplyUse();
  const [values, setValues] = useState<ReplyFieldValues>(() => initialReplyValues(fields));
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [trocandoFicha, setTrocandoFicha] = useState(false);
  const [anexo, setAnexo] = useState<Upload | null>(null);
  const [subindo, setSubindo] = useState(false);
  const [tentou, setTentou] = useState(false);
  const [historico, setHistorico] = useState(false);
  const fotoRef = useRef<HTMLInputElement>(null);

  // ficha padrão: o contato desta conversa
  useEffect(() => {
    if (!ficha && conv && !conv.contact.isGroup) setFicha(fichaDe(conv.contact));
  }, [conv]); // eslint-disable-line react-hooks/exhaustive-deps
  const attrs = useContactAttributes(ficha?.id ?? null).data ?? [];

  /** Valor da ficha para o campo (o atalho), já no formato do campo. */
  const atalho = (f: ReplyField): string | null => {
    if (!f.source || !ficha) return null;
    const fixo = ficha.fixed[f.source];
    if (fixo !== undefined) return fixo?.trim() || null;
    const a = attrs.find((x) => attributeVarKey(x.label) === f.source);
    if (!a?.value.trim()) return null;
    if (f.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(a.value) ? a.value : null;
    return a.type === 'date' ? dataBR(a.value) : a.value;
  };
  /** Atalho só vale se cabe no campo (lista: precisa ser uma das opções). */
  const atalhoValido = (f: ReplyField) => {
    const v = atalho(f);
    if (v === null || f.type === 'multi') return null;
    if (f.type === 'select') return f.options?.some((o) => o.label === v) ? v : null;
    return v;
  };
  const comAtalho = fields.filter((f) => atalhoValido(f) !== null);
  const set = (k: string, v: string | string[]) => setValues((s) => ({ ...s, [k]: v }));
  const preencherTudo = () => setValues((s) => ({ ...s, ...Object.fromEntries(comAtalho.map((f) => [f.key, atalhoValido(f)!])) }));

  const midia: Upload | undefined = reply.askMedia
    ? anexo ?? undefined
    : reply.mediaKey && reply.mediaUrl ? { key: reply.mediaKey, url: reply.mediaUrl, mimeType: reply.mediaMime ?? '', fileName: reply.mediaName ?? 'arquivo', size: 0 } : undefined;
  // mesmo resolvedor do painel: nome do contato e de quem atende já entram; o resto a API troca no envio
  const texto = fillReplyFields(reply.body, fields, values)
    .replace(/\{\{\s*contact\.name\s*\}\}/g, conv?.contact.name ?? conv?.contact.phone ?? '')
    .replace(/\{\{\s*agent\.name\s*\}\}/g, me.data?.name ?? '');
  const faltando = missingReplyFields(fields, values);
  const faltaFoto = !!reply.askMedia && !anexo;

  async function subir(file: File | undefined) {
    if (!file) return;
    setSubindo(true);
    try { setAnexo(await uploadFile(file)); } catch (err) { toast.err(err); } finally { setSubindo(false); }
  }
  // arquivo que veio de fora: "Usar numa resposta" da prévia de imagem ou arrastado para o chat
  useEffect(() => { if (arquivo) void subir(arquivo.file); }, [arquivo?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // prévia na conversa; fechar/enviar tira
  useEffect(() => {
    window.dispatchEvent(new CustomEvent<Previa>(PREVIEW_EVENT, { detail: { text: texto, media: midia, subindo } }));
  }, [texto, midia?.url, subindo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { window.dispatchEvent(new CustomEvent<Previa>(PREVIEW_EVENT, { detail: null })); }, []);

  function concluir(insertOnly: boolean) {
    if (!insertOnly && (faltando.length || faltaFoto || subindo)) { setTentou(true); return; }
    window.dispatchEvent(new CustomEvent<QuickReplyEventDetail>(QUICK_REPLY_EVENT, { detail: { title: reply.title, text: texto, media: midia, insertOnly } }));
    if (!insertOnly) {
      // registro para "Usar um envio anterior": falhar aqui não pode travar o atendimento
      registrar.mutate({
        replyId: reply.id, conversationId, values, text: texto,
        ...(ficha && { aboutContactId: ficha.id }),
        ...(reply.askMedia && anexo && { mediaKey: anexo.key, mediaType: mediaTypeOf(anexo.mimeType), mediaName: anexo.fileName, mediaMime: anexo.mimeType }),
      }, { onError: () => undefined });
    }
    onClose();
  }

  const largo = (f: ReplyField) => f.type === 'longtext' || f.type === 'multi';
  const link = 'text-[11.5px] text-muted hover:text-ink whitespace-nowrap';

  return (
    // `data-overlay`: o Esc do mini-chat do Kanban não fecha a conversa com a faixa aberta
    <div data-overlay className="bg-panel border-t border-line"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      onDragOver={(e) => { if (reply.askMedia && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); } }}
      onDrop={(e) => { if (!reply.askMedia || !e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); void subir(e.dataTransfer.files[0]); }}>
      <form onSubmit={(e) => { e.preventDefault(); concluir(false); }} className="px-3 py-2 space-y-2">
        {/* cabeçalho: modelo, de quem é a ficha, atalhos e fechar */}
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
          <span className="inline-flex items-center gap-1.5 min-w-0 text-[13px] font-semibold text-ink"><Zap size={14} className="text-accent shrink-0" /><span className="truncate">{reply.title}</span></span>
          {fields.some((f) => f.source) && (
            <span className="inline-flex items-center gap-1 min-w-0 text-[11.5px] text-muted">
              ficha de <b className="text-ink truncate max-w-[10rem]">{ficha?.label ?? '—'}</b>
              <button type="button" onClick={() => setTrocandoFicha((v) => !v)} className="text-accent-ink hover:underline">{trocandoFicha ? 'cancelar' : 'trocar'}</button>
            </span>
          )}
          <span className="ml-auto flex items-center gap-3">
            {comAtalho.length > 0 && <button type="button" onClick={preencherTudo} className={link}>⬇ Preencher da ficha</button>}
            <button type="button" onClick={() => setHistorico((v) => !v)} className={cn(link, 'inline-flex items-center gap-1')}><History size={12} /> {historico ? 'Fechar anteriores' : 'Envio anterior'}</button>
            <button type="button" onClick={onClose} className="text-faint hover:text-ink" title="Fechar (Esc)" aria-label="Fechar"><X size={16} /></button>
          </span>
        </div>
        {trocandoFicha && <BuscaFicha onEscolher={(f) => { setFicha(f); setTrocandoFicha(false); }} />}
        {historico && (
          <EnviosAnteriores replyId={reply.id} onEscolher={(u) => {
            setValues({ ...initialReplyValues(fields), ...u.values });
            if (u.about) setFicha({ id: u.about.id, label: u.about.name?.trim() || formatPhone(u.about.phone), fixed: { name: u.about.name, first_name: firstName(u.about.name), last_name: lastName(u.about.name), phone: formatPhone(u.about.phone) } });
            if (reply.askMedia && u.mediaKey && u.mediaUrl) setAnexo({ key: u.mediaKey, url: u.mediaUrl, mimeType: u.mediaMime ?? '', fileName: u.mediaName ?? 'arquivo', size: 0 });
            setHistorico(false);
          }} />
        )}

        {/* campos em duas colunas; texto longo e lista de vários ocupam a linha */}
        <div className="max-h-[38vh] overflow-y-auto scrollbar-thin grid gap-x-3 gap-y-2 sm:grid-cols-2 pr-0.5">
          {fields.map((f, i) => (
            <div key={f.key} className={cn('min-w-0', largo(f) && 'sm:col-span-2')}>
              <Campo f={f} value={values[f.key]} onChange={(v) => set(f.key, v)} atalho={atalhoValido(f)} erro={tentou && faltando.includes(f.label)} autoFocus={i === 0} />
            </div>
          ))}
          {reply.askMedia && (
            <div className="sm:col-span-2 space-y-1">
              <span className="block text-[12px] font-medium text-ink">Foto ou arquivo <span className="text-danger-ink">*</span></span>
              {anexo ? (
                <div className="flex items-center gap-2 rounded-lg bg-field px-2 py-1.5 text-[12.5px]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {anexo.mimeType.startsWith('image/') ? <img src={anexo.url} alt="" className="w-9 h-9 rounded object-cover" /> : <Paperclip size={16} className="text-muted" />}
                  <span className="flex-1 min-w-0 truncate">{anexo.fileName}</span>
                  <button type="button" onClick={() => setAnexo(null)} className="text-faint hover:text-danger" title="Trocar a foto"><X size={14} /></button>
                </div>
              ) : (
                <button type="button" onClick={() => fotoRef.current?.click()} disabled={subindo}
                  className={cn('w-full flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-[12.5px] hover:bg-field', tentou && faltaFoto && !subindo ? 'border-danger text-danger-ink' : 'border-line text-muted')}>
                  {subindo ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />} {subindo ? 'Enviando a foto…' : 'Arraste a foto para a conversa ou clique para escolher'}
                </button>
              )}
              <input ref={fotoRef} type="file" hidden onChange={(e) => { void subir(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <p className="flex-1 min-w-0 text-[11.5px] truncate">
            {tentou && (faltando.length > 0 || faltaFoto)
              ? <span className="text-danger-ink">Falta preencher: {[...faltando, ...(faltaFoto ? ['foto'] : [])].join(', ')}.</span>
              : <span className="text-faint">A prévia aparece na conversa, acima.</span>}
          </p>
          <Button type="button" size="sm" variant="ghost" onClick={() => concluir(true)} title="Coloca a mensagem pronta no campo para um ajuste antes de enviar">Colocar no campo</Button>
          <Button type="submit" size="sm" icon={<Send size={14} />} loading={subindo}>Enviar</Button>
        </div>
      </form>
    </div>
  );
}

/** Um campo do formulário, com o atalho da ficha ao lado. */
function Campo({ f, value, onChange, atalho, erro, autoFocus }: { f: ReplyField; value: string | string[] | undefined; onChange: (v: string | string[]) => void; atalho: string | null; erro: boolean; autoFocus: boolean }) {
  const v = typeof value === 'string' ? value : '';
  const lista = Array.isArray(value) ? value : [];
  const cls = cn(inputCls, erro && 'border-danger ring-1 ring-danger/40');
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="text-[12.5px] font-medium text-ink">{f.label}{f.required && <span className="text-danger-ink"> *</span>}</span>
        {atalho !== null && atalho !== v && (
          <button type="button" onClick={() => onChange(atalho)} title="Usar o valor da ficha" className="min-w-0 truncate rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] text-accent-ink hover:brightness-95">⤷ {f.type === 'date' ? dataBR(atalho) : atalho}</button>
        )}
      </div>
      {f.type === 'longtext' ? (
        <textarea className={cn(cls, 'resize-y')} rows={3} value={v} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} maxLength={2000} />
      ) : f.type === 'select' ? (
        <select className={cls} value={v} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}>
          <option value="">Escolha…</option>
          {f.options?.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
        </select>
      ) : f.type === 'multi' ? (
        <div className={cn('flex flex-wrap gap-1.5 rounded-lg', erro && 'ring-1 ring-danger/40 p-1')}>
          {f.options?.map((o) => {
            const on = lista.includes(o.label);
            return (
              <button key={o.label} type="button" aria-pressed={on} title={o.text || o.label} onClick={() => onChange(on ? lista.filter((x) => x !== o.label) : [...lista, o.label])}
                className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', on ? 'border-accent bg-accent-soft text-accent-ink font-medium' : 'border-line text-muted hover:text-ink')}>
                {o.label}
              </button>
            );
          })}
        </div>
      ) : (
        <input
          className={cls}
          type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text'}
          value={v}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus}
          maxLength={f.type === 'text' ? 500 : undefined}
        />
      )}
    </div>
  );
}

/** Trocar de quem é a ficha dos atalhos: busca na base por nome ou telefone. */
function BuscaFicha({ onEscolher }: { onEscolher: (f: Ficha) => void }) {
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(busca.trim()), 300); return () => clearTimeout(t); }, [busca]);
  const list = useContactsList(q);
  const itens = (list.data?.pages.flatMap((p) => p.items) ?? []).filter((c) => !c.isGroup).slice(0, 8);
  return (
    <div className="space-y-1">
      <div className="relative">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <input autoFocus className={cn(inputCls, 'pl-7 py-1 text-[12.5px]')} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou telefone" aria-label="Buscar contato da ficha" />
      </div>
      {q && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-line bg-panel">
          {list.isLoading && <li className="px-3 py-2 text-faint">Buscando…</li>}
          {!list.isLoading && itens.length === 0 && <li className="px-3 py-2 text-faint">Nenhum contato.</li>}
          {itens.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onEscolher(fichaDe(c))} className="w-full text-left px-3 py-1.5 hover:bg-field">
                <span className="text-ink">{c.name?.trim() || formatPhone(c.phone)}</span> <span className="text-faint">{formatPhone(c.phone)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Envios anteriores deste modelo, com busca no texto. */
function EnviosAnteriores({ replyId, onEscolher }: { replyId: string; onEscolher: (u: NonNullable<ReturnType<typeof useReplyUses>['data']>[number]) => void }) {
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(busca.trim()), 300); return () => clearTimeout(t); }, [busca]);
  const usos = useReplyUses(replyId, q);
  return (
    <div className="rounded-lg border border-line bg-panel p-2 space-y-1.5 text-[12.5px]">
      <input className={cn(inputCls, 'py-1 text-[12.5px]')} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar (ex.: 302, Maria)" aria-label="Buscar envio anterior" />
      <ul className="max-h-56 overflow-y-auto divide-y divide-line">
        {usos.isLoading && <li className="px-2 py-2 text-faint">Carregando…</li>}
        {usos.data?.length === 0 && <li className="px-2 py-2 text-faint">{q ? 'Nada encontrado.' : 'Este modelo ainda não foi enviado.'}</li>}
        {usos.data?.map((u) => (
          <li key={u.id}>
            <button type="button" onClick={() => onEscolher(u)} className="w-full text-left px-2 py-1.5 hover:bg-field">
              <div className="flex items-center gap-1.5 text-[11px] text-faint">
                <ClipboardList size={11} />
                {new Date(u.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}
                {u.about && <> · {u.about.name?.trim() || formatPhone(u.about.phone)}</>}
                {u.userName && <> · por {u.userName}</>}
              </div>
              <div className="text-ink line-clamp-2 whitespace-pre-wrap">{u.text}</div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
