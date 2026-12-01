'use client';
import { useRef } from 'react';
import { DoorClosed, Trash2, Upload, Workflow } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { type TemplateFlow } from '@/lib/hooks';
import { itemsOf, section } from './template-utils';

/**
 * Fluxos não são editados aqui — o editor de fluxos precisa de etiquetas, números e departamentos
 * reais. Monte num cliente (pode ser um de testes), exporte na tela Fluxos e importe aqui.
 */
export function FlowsSection({ items, onChange }: { items: TemplateFlow[]; onChange: (i: TemplateFlow[]) => void }) {
  const file = useRef<HTMLInputElement>(null);
  async function onImport(f: File) {
    try {
      const add = itemsOf<TemplateFlow>(JSON.parse(await f.text()), 'flow');
      // mesmo nome = substitui (reimportar a versão nova do fluxo é o caso comum)
      const names = new Set(add.map((x) => x.name));
      onChange([...items.filter((x) => !names.has(x.name)), ...add]);
      toast.ok(`${add.length} fluxo(s) adicionado(s) — salve para gravar`);
    } catch (err) { toast.err(err instanceof SyntaxError ? 'Arquivo não é um JSON válido.' : err); }
  }
  return (
    <div className={section}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display font-semibold text-ink">Fluxos <span className="text-muted font-normal text-sm">· {items.length}</span></h2>
          <p className="text-[12px] text-muted">Entram no cliente novo <b>desligados</b>, para o admin revisar e ligar depois de conectar o número. Para criar ou alterar, monte o fluxo num cliente, exporte na tela Fluxos e importe aqui (mesmo nome substitui). <b>Encerramento</b> marca os que aparecem no modal de encerrar do cliente.</p>
        </div>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImport(f); }} />
        <Button variant="ghost" size="sm" icon={<Upload size={14} />} onClick={() => file.current?.click()}>Importar JSON</Button>
      </div>
      {!items.length && <p className="text-sm text-muted">Nenhum fluxo.</p>}
      {!!items.length && (
        <div className="rounded-xl border border-line divide-y divide-line">
          {items.map((f, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2">
              <Workflow size={15} className="text-faint shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink">{f.name}</div>
                {f.description && <div className="text-[12px] text-muted truncate">{f.description}</div>}
              </div>
              <button
                title={f.showOnClosing ? 'Aparece no encerramento do cliente novo — clique para tirar' : 'Fora do encerramento — clique para mostrar no modal de encerrar'}
                className={cn('flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold', f.showOnClosing ? 'text-accent-ink bg-accent-soft' : 'text-faint hover:text-ink')}
                onClick={() => onChange(items.map((x, j) => (j === i ? { ...x, showOnClosing: !x.showOnClosing } : x)))}
              >
                <DoorClosed size={14} /> Encerramento
              </button>
              <button title="Remover" className="text-faint hover:text-danger p-1" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Agentes de IA e tipos de ticket do modelo: como os fluxos, não são editados aqui — vêm da
 * exportação de um cliente (mesmo nome substitui) e podem ser removidos.
 */
export function PortableSection<T extends { name: string }>({ kind, icon, titulo, texto, items, detalhe, onChange }: {
  kind: 'ai-agent' | 'ticket-type'; icon: React.ReactNode; titulo: string; texto: React.ReactNode; items: T[]; detalhe: (x: T) => string; onChange: (i: T[]) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  async function onImport(f: File) {
    try {
      const add = itemsOf<T>(JSON.parse(await f.text()), kind);
      const names = new Set(add.map((x) => x.name.toLowerCase()));
      onChange([...items.filter((x) => !names.has(x.name.toLowerCase())), ...add]);
      toast.ok(`${add.length} item(ns) adicionado(s) — salve para gravar`);
    } catch (err) { toast.err(err instanceof SyntaxError ? 'Arquivo não é um JSON válido.' : err); }
  }
  return (
    <div className={section}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display font-semibold text-ink">{titulo} <span className="text-muted font-normal text-sm">· {items.length}</span></h2>
          <p className="text-[12px] text-muted">{texto}</p>
        </div>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImport(f); }} />
        <Button variant="ghost" size="sm" icon={<Upload size={14} />} onClick={() => file.current?.click()}>Importar JSON</Button>
      </div>
      {!items.length && <p className="text-sm text-muted">Nenhum.</p>}
      {!!items.length && (
        <div className="rounded-xl border border-line divide-y divide-line">
          {items.map((x, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2">
              {icon}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink">{x.name}</div>
                <div className="text-[12px] text-muted truncate">{detalhe(x)}</div>
              </div>
              <button title="Remover" className="text-faint hover:text-danger p-1" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
