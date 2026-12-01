'use client';
import { useState } from 'react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { GripVertical, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Modal, inputCls } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import { type TemplateTag } from '@/lib/hooks';
import { PALETTE, ColorPopover } from '@/components/ui/ColorSwatches';
import { section } from './template-utils';

/**
 * Tags com que o cliente nasce — as mesmas opções da tela de Tags: cor, etapa do Kanban e
 * "aparece no encerramento". A ordem é a das colunas do Kanban. Sem lista própria, o cliente
 * recebe as tags de encerramento do catálogo (ou as do formato antigo do modelo); a primeira
 * edição copia essa lista para o modelo.
 */
export function TagsSection({ value, fallback, labels, onChange }: { value?: TemplateTag[]; fallback: TemplateTag[]; labels: { won: string; lost: string }; onChange: (t: TemplateTag[] | undefined) => void }) {
  const list = value ?? fallback;
  const [nomes, setNomes] = useState('');
  const [novaWon, setNovaWon] = useState(false);
  const [novaLost, setNovaLost] = useState(true);
  const [menuEnc, setMenuEnc] = useState(false);
  const [novaKanban, setNovaKanban] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [corDe, setCorDe] = useState<string | null>(null);
  const [corLote, setCorLote] = useState(false);
  const [conflitoDe, setConflitoDe] = useState<string | null>(null);
  // tag removida sai também do "Conflita com" das outras
  const commit = (l: TemplateTag[]) => {
    const nomes = new Set(l.map((t) => t.name));
    onChange(l.map((t) => (t.conflictsWith?.some((n) => !nomes.has(n)) ? { ...t, conflictsWith: t.conflictsWith.filter((n) => nomes.has(n)) } : t)));
    setSel((s) => s.filter((n) => l.some((t) => t.name === n)));
  };
  // o par é simétrico: vale estar na lista de qualquer um dos dois lados
  const opostas = (nome: string) => new Set([...(list.find((t) => t.name === nome)?.conflictsWith ?? []), ...list.filter((t) => t.conflictsWith?.includes(nome)).map((t) => t.name)]);
  function alternarConflito(a: string, b: string, on: boolean) {
    commit(list.map((t) => {
      const outra = t.name === a ? b : t.name === b ? a : null;
      if (!outra) return t;
      const l = (t.conflictsWith ?? []).filter((n) => n !== outra);
      // grava num lado só (o da tag aberta); desligar tira dos dois
      if (on && t.name === a) l.push(b);
      return { ...t, conflictsWith: l.length ? l : undefined };
    }));
  }
  const patch = (names: string[], p: Partial<TemplateTag>) => commit(list.map((t) => (names.includes(t.name) ? { ...t, ...p } : t)));
  // arrastar = ordem das colunas do Kanban do cliente que nascer do modelo
  function onDragEnd(r: DropResult) {
    if (!r.destination || r.destination.index === r.source.index) return;
    const l = [...list];
    const [movida] = l.splice(r.source.index, 1);
    l.splice(r.destination.index, 0, movida);
    commit(l);
  }
  const todas = list.length > 0 && sel.length === list.length;

  function add() {
    const existentes = new Set(list.map((t) => t.name.toLowerCase()));
    const novas = [...new Set(nomes.split(/\r?\n|;/).map((n) => n.trim().slice(0, 40)).filter(Boolean))].filter((n) => !existentes.has(n.toLowerCase()));
    if (!novas.length) return toast.err(nomes.trim() ? 'Essas tags já estão na lista.' : 'Digite o nome da tag.');
    if (list.length + novas.length > 200) return toast.err('No máximo 200 tags no modelo.');
    // cores variadas para começar; cada uma se ajusta clicando na bolinha
    commit([...list, ...novas.map((name, i) => ({ name, color: PALETTE[(list.length + i) % PALETTE.length], isKanban: novaKanban, showOnWon: novaWon, showOnLost: novaLost }))]);
    setNomes('');
  }

  const sw = (on: boolean, onClick: () => void, label: string) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} className={cn('relative w-9 h-5 rounded-full transition-colors', on ? 'bg-ok' : 'bg-line')}>
      <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all', on ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );

  return (
    <div className={section}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display font-semibold text-ink">Tags</h2>
          <p className="text-[12px] text-muted">Tags com que o cliente nasce, com cor e etapa do Kanban. As marcadas em {labels.won} / {labels.lost} viram os MOTIVOS de encerramento do cliente novo. Os nomes são definidos acima, em Atendimento. Arraste para ordenar — é a ordem das colunas do Kanban. {value ? 'Lista própria do modelo.' : 'Usando as tags de encerramento do catálogo — editar copia a lista para o modelo.'}</p>
        </div>
        {value && <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => { setSel([]); onChange(undefined); }}>Voltar às do catálogo</Button>}
      </div>

      {list.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 text-xs">
          <input type="checkbox" aria-label="Selecionar todas" checked={todas} ref={(el) => { if (el) el.indeterminate = sel.length > 0 && !todas; }} onChange={() => setSel(todas ? [] : list.map((t) => t.name))} />
          <span className="text-muted flex-1 min-w-[8rem]">{sel.length ? `${sel.length} selecionada(s)` : `Selecionar todas (${list.length})`}</span>
          {sel.length > 0 && (
            <>
              <div className="relative">
                <Button size="sm" variant="ghost" onClick={() => setMenuEnc((v) => !v)}>Encerramento</Button>
                {menuEnc && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setMenuEnc(false)} />
                    <div className="absolute left-0 top-full mt-1 z-30 w-60 rounded-lg border border-line bg-panel p-1.5 shadow-lg text-[12.5px]">
                      {([['showOnWon', labels.won], ['showOnLost', labels.lost]] as const).map(([campo, rotulo]) => (
                        <div key={campo} className="flex items-center gap-1 px-1.5 py-1">
                          <span className="flex-1 text-ink font-medium">{rotulo}</span>
                          <button type="button" className="rounded px-2 py-0.5 text-ok hover:bg-ok-soft" onClick={() => { setMenuEnc(false); patch(sel, { [campo]: true }); }}>Mostrar</button>
                          <button type="button" className="rounded px-2 py-0.5 text-muted hover:bg-field" onClick={() => { setMenuEnc(false); patch(sel, { [campo]: false }); }}>Tirar</button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <Button size="sm" variant="ghost" onClick={() => patch(sel, { isKanban: true })}>Pôr no Kanban</Button>
              <Button size="sm" variant="ghost" onClick={() => patch(sel, { isKanban: false })}>Tirar do Kanban</Button>
              <div className="relative">
                <Button size="sm" variant="ghost" onClick={() => setCorLote((v) => !v)}>Cor</Button>
                {corLote && <ColorPopover align="right" onClose={() => setCorLote(false)} onPick={(c) => { setCorLote(false); patch(sel, { color: c }); }} />}
              </div>
              <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 size={13} />} onClick={() => commit(list.filter((t) => !sel.includes(t.name)))}>Remover</Button>
            </>
          )}
        </div>
      )}

      {list.length > 0 && (
        <div className="rounded-xl border border-line overflow-hidden">
          <div className="flex items-end gap-2 px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-wide text-faint border-b border-line">
            <span className="w-9 shrink-0" />
            <span className="w-5 shrink-0" />
            <span className="flex-1">Tag</span>
            <span className="w-16 text-center">Kanban</span>
            <span className="w-20 text-center leading-tight">{labels.won}</span>
            <span className="w-20 text-center leading-tight">{labels.lost}</span>
            <span className="w-16 text-center leading-tight">Conflita com</span>
            <span className="w-7 shrink-0" />
          </div>
          <DragDropContext onDragEnd={onDragEnd}>
            <Droppable droppableId="tags-modelo">
              {(drop) => (
                <div ref={drop.innerRef} {...drop.droppableProps} className="divide-y divide-line">
                  {list.map((t, i) => (
                    <Draggable key={t.name} draggableId={t.name} index={i}>
                      {(drag, snap) => (
                        <div ref={drag.innerRef} {...drag.draggableProps} className={cn('flex items-center gap-2 px-3 py-1.5 text-sm text-ink bg-panel', sel.includes(t.name) && 'bg-accent-soft/40', snap.isDragging && 'shadow-lg rounded-lg ring-1 ring-line')}>
                          <span className="w-9 shrink-0 flex items-center gap-1">
                            <span {...drag.dragHandleProps} title="Arraste para reordenar" className="text-faint hover:text-ink cursor-grab"><GripVertical size={14} /></span>
                            <input type="checkbox" aria-label={`Selecionar ${t.name}`} checked={sel.includes(t.name)} onChange={() => setSel((s) => (s.includes(t.name) ? s.filter((x) => x !== t.name) : [...s, t.name]))} />
                          </span>
                          <div className="relative w-5 shrink-0">
                            <button type="button" onClick={() => setCorDe(corDe === t.name ? null : t.name)} title="Trocar a cor" aria-label={`Cor de ${t.name}`} className="w-4 h-4 rounded-full block border border-line hover:ring-2 hover:ring-line" style={{ background: t.color ?? '#6366f1' }} />
                            {corDe === t.name && <ColorPopover value={t.color} onClose={() => setCorDe(null)} onPick={(c) => { setCorDe(null); patch([t.name], { color: c }); }} />}
                          </div>
                          <span className="flex-1 min-w-0 truncate"><span className="text-[11px] text-white rounded px-1.5 py-0.5" style={{ background: t.color ?? '#6366f1' }}>{t.name}</span></span>
                          <span className="w-16 flex justify-center">{sw(!!t.isKanban, () => patch([t.name], { isKanban: !t.isKanban }), `${t.name} no Kanban`)}</span>
                          <span className="w-20 flex justify-center">{sw(!!t.showOnWon, () => patch([t.name], { showOnWon: !t.showOnWon }), `${t.name} ao encerrar como ${labels.won}`)}</span>
                          <span className="w-20 flex justify-center">{sw(!!t.showOnLost, () => patch([t.name], { showOnLost: !t.showOnLost }), `${t.name} ao encerrar como ${labels.lost}`)}</span>
                          <span className="w-16 flex justify-center">
                            {(() => {
                              const n = opostas(t.name).size;
                              return (
                                <button type="button" onClick={() => setConflitoDe(t.name)} title="Tags que saem quando esta é marcada" aria-label={`Conflitos de ${t.name}`} className={cn('rounded px-1.5 h-6 text-[11.5px] tnum', n ? 'text-accent bg-accent-soft font-medium' : 'text-faint hover:text-ink hover:bg-field')}>
                                  ⇄ {n || '—'}
                                </button>
                              );
                            })()}
                          </span>
                          <button title="Remover" className="w-7 shrink-0 text-faint hover:text-danger p-1" onClick={() => commit(list.filter((_, j) => j !== i))}><X size={13} /></button>
                        </div>
                      )}
                    </Draggable>
                  ))}
                  {drop.placeholder}
                </div>
              )}
            </Droppable>
          </DragDropContext>
        </div>
      )}

      {conflitoDe && (() => {
        const ops = opostas(conflitoDe);
        // tag marcada só em Comprou/Não comprou vira motivo no cliente novo, não tag: não tem conflito
        const viraTag = (t: TemplateTag) => !!t.isKanban || !(t.showOnWon || t.showOnLost);
        const aberta = list.find((t) => t.name === conflitoDe);
        return (
          <Modal open onClose={() => setConflitoDe(null)} title={`“${conflitoDe}” conflita com`} width="max-w-md">
            <p className="text-xs text-muted mb-2">No cliente novo, marcar <b>{conflitoDe}</b> tira estas tags (e marcar uma delas tira {conflitoDe}). Só as opostas diretas — nunca em cadeia. Até 20.</p>
            {aberta && !viraTag(aberta) && <p className="text-xs text-warn-ink bg-warn-soft rounded-lg px-3 py-2 mb-2">Esta tag vira motivo de encerramento no cliente novo (está só em {labels.won}/{labels.lost}), então os conflitos dela não valem. Ligue o Kanban para ela continuar tag.</p>}
            <div className="max-h-80 overflow-y-auto divide-y divide-line rounded-lg border border-line">
              {list.filter((t) => t.name !== conflitoDe).map((t) => {
                const on = ops.has(t.name);
                const cheio = !on && (ops.size >= 20 || opostas(t.name).size >= 20);
                return (
                  <label key={t.name} className={cn('flex items-center gap-2 px-3 py-1.5 text-sm', cheio ? 'opacity-50' : 'cursor-pointer hover:bg-field')}>
                    <input type="checkbox" checked={on} disabled={cheio} onChange={(e) => alternarConflito(conflitoDe, t.name, e.target.checked)} />
                    <span className="text-[11px] text-white rounded px-1.5 py-0.5" style={{ background: t.color ?? '#6366f1' }}>{t.name}</span>
                    {!viraTag(t) && <span className="text-[11px] text-faint ml-auto">vira motivo — não vale</span>}
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end mt-3"><Button size="sm" onClick={() => setConflitoDe(null)}>Pronto</Button></div>
          </Modal>
        );
      })()}

      <div className="space-y-2">
        <textarea className={cn(inputCls, 'resize-none font-mono text-[13px]')} rows={3} value={nomes} onChange={(e) => setNomes(e.target.value)} placeholder={'Adicionar tags — uma por linha (ou separadas por ;)\nReceita vencida\nAchou caro'} aria-label="Nomes das tags a adicionar" />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="text-muted">Aparecem ao encerrar como:</span>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={novaWon} onChange={(e) => setNovaWon(e.target.checked)} /> {labels.won}</label>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={novaLost} onChange={(e) => setNovaLost(e.target.checked)} /> {labels.lost}</label>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={novaKanban} onChange={(e) => setNovaKanban(e.target.checked)} /> Viram etapas do Kanban</label>
          <Button variant="ghost" size="sm" icon={<Plus size={14} />} onClick={add}>Adicionar</Button>
        </div>
      </div>
    </div>
  );
}
