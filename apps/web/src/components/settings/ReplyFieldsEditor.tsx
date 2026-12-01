'use client';
import { useState } from 'react';
import { ArrowDown, ArrowUp, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  attributeVarKey, CONTACT_FIXED_KEYS, REPLY_FIELD_FIXED_SOURCES, REPLY_FIELD_TYPES, REPLY_FIELDS_MAX, replyFieldKey,
  type ReplyField, type ReplyFieldType,
} from '@atendo/shared';
import { inputCls } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { useContactAttributeLabels } from '@/lib/hooks';

const tipoNome = (t: ReplyFieldType) => REPLY_FIELD_TYPES.find((x) => x.id === t)?.label ?? t;

/** "Rótulo" ou "Rótulo = texto que entra na mensagem", uma por linha. */
const opcoesParaTexto = (f: ReplyField) => (f.options ?? []).map((o) => (o.text ? `${o.label} = ${o.text}` : o.label)).join('\n');
const textoParaOpcoes = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.indexOf('=');
  if (i < 0) return { label: l.slice(0, 80) };
  const label = l.slice(0, i).trim().slice(0, 80);
  const text = l.slice(i + 1).trim();
  return text ? { label, text } : { label };
}).filter((o) => o.label);

/**
 * Campos para preencher de uma resposta rápida (docs/respostas-rapidas.md#campos-para-preencher).
 * Criar um campo já coloca `{{campo.<chave>}}` no fim do texto (dá para mover ou inserir pelo
 * menu de variáveis). O atalho da ficha só sugere — nunca preenche sozinho.
 */
export function ReplyFieldsEditor({ fields, onChange, onInsert }: { fields: ReplyField[]; onChange: (f: ReplyField[]) => void; onInsert: (token: string) => void }) {
  const [editando, setEditando] = useState<{ index: number | null; f: ReplyField; opcoes: string } | null>(null);
  const labels = useContactAttributeLabels().data ?? [];
  const livres = [...new Map(labels.map((l) => [attributeVarKey(l.label), l.label])).entries()].filter(([k]) => k && !(CONTACT_FIXED_KEYS as readonly string[]).includes(k));
  const nomeFonte = (s?: string) => (s ? REPLY_FIELD_FIXED_SOURCES.find((x) => x.key === s)?.label ?? livres.find(([k]) => k === s)?.[1] ?? s : null);

  function salvar() {
    if (!editando) return;
    const label = editando.f.label.trim();
    if (!label) return;
    const outras = fields.filter((_, i) => i !== editando.index).map((f) => f.key);
    // chave nova só para campo novo: renomear não quebra o `{{campo.x}}` que já está no texto
    let key = editando.index === null ? replyFieldKey(label) : editando.f.key;
    if (editando.index === null) { const base = key; let n = 2; while (outras.includes(key)) key = `${base}_${n++}`.slice(0, 40); }
    const lista = editando.f.type === 'select' || editando.f.type === 'multi';
    const f: ReplyField = {
      key, label, type: editando.f.type,
      ...(editando.f.required && { required: true }),
      ...(lista && { options: textoParaOpcoes(editando.opcoes) }),
      ...(editando.f.now && (editando.f.type === 'date' || editando.f.type === 'time') && { now: true }),
      ...(editando.f.source && editando.f.type !== 'multi' && { source: editando.f.source }),
    };
    if (editando.index === null) {
      onChange([...fields, f]);
      onInsert(`{{campo.${key}}}`);
    } else {
      onChange(fields.map((x, i) => (i === editando.index ? f : x)));
    }
    setEditando(null);
  }
  const mover = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= fields.length) return;
    const n = [...fields];
    [n[i], n[j]] = [n[j], n[i]];
    onChange(n);
  };

  return (
    <div className="space-y-2">
      {fields.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {fields.map((f, i) => (
            <li key={f.key} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
              <ClipboardList size={13} className="text-accent shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                <b className="text-ink">{f.label}</b>{f.required && <span className="text-danger-ink"> *</span>}
                <span className="text-muted"> · {tipoNome(f.type)}{f.now ? (f.type === 'date' ? ' (hoje)' : ' (agora)') : ''}{f.source ? ` · atalho: ${nomeFonte(f.source)}` : ''}</span>
                <code className="ml-1.5 text-[11px] text-faint">{`{{campo.${f.key}}}`}</code>
              </span>
              <button type="button" onClick={() => onInsert(`{{campo.${f.key}}}`)} className="text-[11px] text-accent-ink underline shrink-0">inserir</button>
              <button type="button" onClick={() => mover(i, -1)} disabled={i === 0} className="text-faint hover:text-ink disabled:opacity-30" aria-label={`Subir ${f.label}`}><ArrowUp size={13} /></button>
              <button type="button" onClick={() => mover(i, 1)} disabled={i === fields.length - 1} className="text-faint hover:text-ink disabled:opacity-30" aria-label={`Descer ${f.label}`}><ArrowDown size={13} /></button>
              <button type="button" onClick={() => setEditando({ index: i, f, opcoes: opcoesParaTexto(f) })} className="text-faint hover:text-ink" aria-label={`Editar ${f.label}`}><Pencil size={13} /></button>
              <button type="button" onClick={() => onChange(fields.filter((_, x) => x !== i))} className="text-faint hover:text-danger" aria-label={`Excluir ${f.label}`}><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}

      {editando ? (
        <div className="rounded-lg border border-accent/40 bg-field/60 p-3 space-y-2 text-[12.5px]">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-muted">Nome do campo</span>
              <input className={inputCls} value={editando.f.label} onChange={(e) => setEditando({ ...editando, f: { ...editando.f, label: e.target.value } })} maxLength={60} placeholder="Ex.: Apto, Data, Artigos" autoFocus />
            </label>
            <label className="space-y-1">
              <span className="text-muted">Tipo</span>
              <select className={inputCls} value={editando.f.type} onChange={(e) => setEditando({ ...editando, f: { ...editando.f, type: e.target.value as ReplyFieldType } })}>
                {REPLY_FIELD_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
          </div>
          {(editando.f.type === 'select' || editando.f.type === 'multi') && (
            <label className="block space-y-1">
              <span className="text-muted">Opções, uma por linha. Para entrar um texto maior na mensagem: <code>Rótulo = texto</code></span>
              <textarea className={cn(inputCls, 'resize-y font-mono text-[12px]')} rows={4} value={editando.opcoes} onChange={(e) => setEditando({ ...editando, opcoes: e.target.value })} placeholder={'Bloco A\nBloco B\nArt. 12 = Art. 12 – É proibido barulho após as 22h.'} />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!!editando.f.required} onChange={(e) => setEditando({ ...editando, f: { ...editando.f, required: e.target.checked } })} /> Obrigatório</label>
            {(editando.f.type === 'date' || editando.f.type === 'time') && (
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!!editando.f.now} onChange={(e) => setEditando({ ...editando, f: { ...editando.f, now: e.target.checked } })} /> Começar com {editando.f.type === 'date' ? 'hoje' : 'agora'}</label>
            )}
            {editando.f.type !== 'multi' && (
              <label className="inline-flex items-center gap-1.5">
                Atalho da ficha
                <select className={cn(inputCls, 'w-auto py-1')} value={editando.f.source ?? ''} onChange={(e) => setEditando({ ...editando, f: { ...editando.f, source: e.target.value || undefined } })}>
                  <option value="">Nenhum</option>
                  <optgroup label="Ficha">{REPLY_FIELD_FIXED_SOURCES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</optgroup>
                  {livres.length > 0 && <optgroup label="Campos personalizados">{livres.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>}
                </select>
              </label>
            )}
          </div>
          <p className="text-[11px] text-faint">O atalho só aparece ao lado do campo na hora do envio; quem envia decide se usa.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button type="button" size="sm" onClick={salvar} disabled={!editando.f.label.trim()}>{editando.index === null ? 'Adicionar campo' : 'Salvar campo'}</Button>
          </div>
        </div>
      ) : (
        fields.length < REPLY_FIELDS_MAX && (
          <button type="button" onClick={() => setEditando({ index: null, f: { key: '', label: '', type: 'text' }, opcoes: '' })} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-1.5 text-[12.5px] text-muted hover:bg-field hover:text-ink">
            <Plus size={13} /> Campo para preencher
          </button>
        )
      )}
    </div>
  );
}
