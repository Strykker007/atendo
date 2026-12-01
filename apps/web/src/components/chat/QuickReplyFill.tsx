'use client';
import { useEffect, useMemo, useState } from 'react';
import { Camera, ClipboardList, History, Loader2, Paperclip, Search, X } from 'lucide-react';
import {
  attributeVarKey, fillReplyFields, replyNeedsForm, firstName, initialReplyValues, lastName, missingReplyFields,
  type ReplyField, type ReplyFieldValues,
} from '@atendo/shared';
import { Modal, inputCls } from '@/components/ui/Modal';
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

/** Evento: painel e atalho `/` pedem o formulário; o chat aberto (`QuickReplyFillHost`) mostra. */
const FILL_EVENT = 'atendo:quick-reply-fill';
export const openQuickReplyForm = (reply: QuickReplyItem) => window.dispatchEvent(new CustomEvent<QuickReplyItem>(FILL_EVENT, { detail: reply }));

/**
 * Fica no chat: o atalho `/` some ao escolher, então o formulário não pode morar nele. Trocar de
 * conversa fecha (o modelo era para a conversa anterior).
 */
export function QuickReplyFillHost({ conversationId }: { conversationId: string }) {
  const [aberto, setAberto] = useState<QuickReplyItem | null>(null);
  useEffect(() => {
    const h = (e: Event) => setAberto((e as CustomEvent<QuickReplyItem>).detail);
    window.addEventListener(FILL_EVENT, h);
    return () => window.removeEventListener(FILL_EVENT, h);
  }, []);
  useEffect(() => setAberto(null), [conversationId]);
  return aberto ? <QuickReplyFillModal key={aberto.id} reply={aberto} conversationId={conversationId} onClose={() => setAberto(null)} /> : null;
}

/**
 * Formulário de um modelo de resposta (docs/respostas-rapidas.md#campos-para-preencher).
 *
 * Os campos começam vazios: a ficha só aparece como ATALHO ao lado de cada um (`⤷ 302`) e em
 * "Preencher tudo da ficha" — quem envia decide o que aproveitar. "Ficha de" começa no contato da
 * conversa e pode ser trocada: mandar a notificação do 302 para o subsíndico usa a ficha do
 * morador, não a de quem recebe. Enviar segue pelo caminho de sempre (evento da resposta rápida);
 * o envio fica registrado para "Usar um envio anterior".
 */
export function QuickReplyFillModal({ reply, conversationId, onClose }: { reply: QuickReplyItem; conversationId: string; onClose: () => void }) {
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
  const sobraVariavel = /\{\{[^{}]+\}\}/.test(texto);

  async function subir(file: File | undefined) {
    if (!file) return;
    setSubindo(true);
    try { setAnexo(await uploadFile(file)); } catch (err) { toast.err(err); } finally { setSubindo(false); }
  }

  function concluir(insertOnly: boolean) {
    if (!insertOnly && (faltando.length || faltaFoto)) { setTentou(true); return; }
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

  return (
    <Modal open onClose={onClose} title={reply.title} width="max-w-3xl">
      <form onSubmit={(e) => { e.preventDefault(); concluir(false); }} className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="space-y-3 min-w-0">
          {/* de quem é a ficha dos atalhos */}
          {fields.some((f) => f.source) && (
            <div className="rounded-lg bg-field px-3 py-2 text-[12.5px] space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">Ficha de</span>
                <b className="text-ink truncate max-w-[14rem]">{ficha?.label ?? '—'}</b>
                <button type="button" onClick={() => setTrocandoFicha((v) => !v)} className="text-accent-ink underline">{trocandoFicha ? 'cancelar' : 'trocar'}</button>
                {comAtalho.length > 0 && <button type="button" onClick={preencherTudo} className="ml-auto rounded-md border border-line bg-panel px-2 py-0.5 font-medium text-ink hover:bg-accent-soft">⬇ Preencher tudo da ficha</button>}
              </div>
              {trocandoFicha && <BuscaFicha onEscolher={(f) => { setFicha(f); setTrocandoFicha(false); }} />}
            </div>
          )}

          <button type="button" onClick={() => setHistorico((v) => !v)} className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-ink"><History size={13} /> {historico ? 'Fechar envios anteriores' : 'Usar um envio anterior'}</button>
          {historico && (
            <EnviosAnteriores replyId={reply.id} onEscolher={(u) => {
              setValues({ ...initialReplyValues(fields), ...u.values });
              if (u.about) setFicha({ id: u.about.id, label: u.about.name?.trim() || formatPhone(u.about.phone), fixed: { name: u.about.name, first_name: firstName(u.about.name), last_name: lastName(u.about.name), phone: formatPhone(u.about.phone) } });
              if (reply.askMedia && u.mediaKey && u.mediaUrl) setAnexo({ key: u.mediaKey, url: u.mediaUrl, mimeType: u.mediaMime ?? '', fileName: u.mediaName ?? 'arquivo', size: 0 });
              setHistorico(false);
            }} />
          )}

          {fields.map((f, i) => (
            <Campo key={f.key} f={f} value={values[f.key]} onChange={(v) => set(f.key, v)} atalho={atalhoValido(f)} erro={tentou && faltando.includes(f.label)} autoFocus={i === 0} />
          ))}

          {reply.askMedia && (
            <div className="space-y-1">
              <span className="block text-[12.5px] font-medium text-ink">Foto ou arquivo <span className="text-danger-ink">*</span></span>
              {anexo ? (
                <div className="flex items-center gap-2 rounded-lg bg-field px-3 py-2 text-sm">
                  {anexo.mimeType.startsWith('image/') ? <img src={anexo.url} alt="" className="w-12 h-12 rounded object-cover" /> : <Paperclip size={18} className="text-muted" />}
                  <span className="flex-1 min-w-0 truncate">{anexo.fileName}</span>
                  <button type="button" onClick={() => setAnexo(null)} className="text-faint hover:text-danger" title="Remover"><X size={15} /></button>
                </div>
              ) : (
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); void subir(e.dataTransfer.files?.[0]); }}
                  className={cn('flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm cursor-pointer hover:bg-field', tentou && faltaFoto ? 'border-danger text-danger-ink' : 'border-line text-muted')}
                >
                  {subindo ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} {subindo ? 'Enviando…' : 'Arraste a foto aqui ou clique para escolher'}
                  <input type="file" hidden onChange={(e) => { void subir(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              )}
            </div>
          )}
          {tentou && (faltando.length > 0 || faltaFoto) && (
            <p className="text-xs text-danger-ink">Falta preencher: {[...faltando, ...(faltaFoto ? ['foto'] : [])].join(', ')}.</p>
          )}
        </div>

        {/* prévia: como o contato vai ver */}
        <div className="min-w-0 space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-faint">Prévia</span>
          <div className="rounded-xl bg-field p-3">
            <div className="ml-auto max-w-full rounded-lg bg-accent-soft px-3 py-2 text-[13px] text-ink shadow-sm">
              {midia && (midia.mimeType.startsWith('image/')
                ? <img src={midia.url} alt="" className="mb-1.5 max-h-40 w-full rounded object-cover" />
                : <div className="mb-1.5 flex items-center gap-1.5 text-muted"><Paperclip size={13} />{midia.fileName}</div>)}
              <p className="whitespace-pre-wrap break-words">{texto || <span className="text-faint">(sem texto)</span>}</p>
            </div>
          </div>
          {sobraVariavel && <p className="text-[11px] text-faint">As outras {'{{variáveis}}'} são preenchidas no envio.</p>}
        </div>

        {/* rodapé grudado no fim do modal */}
        <div className="md:col-span-2 sticky bottom-0 -mx-5 -mb-5 px-5 py-3 bg-panel flex flex-wrap justify-end gap-2 border-t border-line">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="button" variant="ghost" onClick={() => concluir(true)} title="Coloca a mensagem pronta no campo para um ajuste antes de enviar">Colocar no campo</Button>
          <Button type="submit">Enviar</Button>
        </div>
      </form>
    </Modal>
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
