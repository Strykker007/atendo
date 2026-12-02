'use client';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, Search, Percent, Repeat } from 'lucide-react';
import { FINANCE_PAYMENT_METHODS, FINANCE_PAYMENT_METHOD_LABEL, FINANCE_SECTION_LABEL, isValidCpfCnpj, type FinancePaymentMethod, type FinanceSection } from '@atendo/shared';
import { cn, formatDoc } from '@/lib/utils';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useClosingWrite, type ClosingConfig, type ClosingSummary, type FinanceEntryRow } from '@/lib/hooks';

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const dataBR = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('pt-BR');

export const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export const mesAtual = () => hojeSP().slice(0, 7);

export const nomeMes = (p: string) => new Date(`${p}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

export const mesCurto = (p: string) => new Date(`${p}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace('.', '');

/** ordem das saídas no fechamento (DRE) e nas listas */
export const SAIDAS: FinanceSection[] = ['tax', 'cost', 'expense', 'payroll', 'prolabore'];

const metodo = (m: string | null) => (m ? FINANCE_PAYMENT_METHOD_LABEL[m as FinancePaymentMethod] ?? m : null);

/** barra de filtros: abas, selects e busca na mesma altura (h-9) */
export const barra = 'flex items-center gap-1 rounded-lg bg-field p-1 h-9 text-xs overflow-x-auto max-w-full';

export const aba = (on: boolean) => cn('h-7 px-2.5 rounded-md font-medium whitespace-nowrap', on ? 'bg-panel shadow-sm text-ink' : 'text-muted hover:text-ink');

/** valor só de leitura com cara de campo (mesma altura e borda dos inputs) */
export const Fixo = ({ children }: { children: React.ReactNode }) => <div className={cn(inputCls, 'bg-field text-muted flex items-center gap-2 min-h-[38px]')}>{children}</div>;

export type Config = ClosingConfig;

/** DRE simplificado do mês. Fechamento antigo não tem impostos/custos separados (`?? 0`). */
export function Conta({ s }: { s: ClosingSummary }) {
  const linha = (rotulo: string, v: number, sinal: '+' | '−' | '=', forte?: boolean) => (
    <li className={cn('flex justify-between gap-3 py-1', forte && 'font-semibold text-ink border-t border-line pt-2')}>
      <span className={forte ? '' : 'text-muted'}>{sinal === '=' ? '' : `${sinal} `}{rotulo}</span>
      <span className={cn('tnum', sinal === '−' && v > 0 && 'text-danger-ink')}>{sinal === '−' && v > 0 ? `−${brl(v)}` : brl(v)}</span>
    </li>
  );
  return (
    <ul className="text-sm">
      {linha('Recebido de clientes', s.receivedClients, '+')}
      {linha('Outras entradas', s.otherIncome, '+')}
      {linha('Impostos', s.taxes ?? 0, '−')}
      {linha('Custos do serviço', s.costs ?? 0, '−')}
      {linha('Despesas', s.expenses, '−')}
      {linha('Folha e encargos', s.payroll, '−')}
      {linha('Pró-labore', s.prolabore, '−')}
      {linha('Resultado', s.result, '=', true)}
      {linha(`Reserva do caixa (${s.reservePercent.toLocaleString('pt-BR')}%)`, s.reserve, '−')}
      {linha('A distribuir entre os sócios', s.distributable, '=', true)}
      {(s.unpaid ?? 0) > 0 && <li className="pt-2 text-[11px] text-warn-ink">{brl(s.unpaid!)} das saídas ainda não foram pagas (já estão descontadas acima).</li>}
    </ul>
  );
}

/** Linha de detalhe: fornecedor, documento, parcela, forma, fixo/automático. */
export function Detalhe({ e, comMes }: { e: FinanceEntryRow; comMes?: boolean }) {
  const itens = [
    e.supplier, e.tenant, e.documentNumber && `Doc. ${e.documentNumber}`, e.installmentTotal && `parcela ${e.installmentNo}/${e.installmentTotal}`,
    metodo(e.paymentMethod), comMes && `competência ${mesCurto(e.period)}`,
  ].filter(Boolean);
  return (
    <div className="flex items-center gap-1 flex-wrap text-[11px] text-faint no-underline">
      {e.recurringId && <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 bg-field text-muted"><Repeat size={10} /> fixo</span>}
      {e.taxRuleId && <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 bg-field text-muted" title={e.amountLocked ? 'Valor corrigido à mão: não recalcula mais' : 'Recalcula com o que entra no mês até ser pago'}><Percent size={10} /> automático{e.amountLocked && ' · valor da guia'}</span>}
      {itens.length > 0 && <span>{itens.join(' · ')}</span>}
      {e.notes && <span title={e.notes} className="truncate max-w-[16rem]">· {e.notes}</span>}
    </div>
  );
}

/** Categorias agrupadas pelo grupo do fechamento; a atual aparece mesmo desativada. */
export function SelectCategoria({ cats, value, onChange, kind, sections }: { cats: Config['categories']; value: string; onChange: (id: string) => void; kind?: 'income' | 'expense'; sections?: FinanceSection[] }) {
  const grupos = (sections ?? (kind === 'income' ? ['revenue'] : kind === 'expense' ? SAIDAS : ['revenue', ...SAIDAS]) as FinanceSection[]);
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value="">Escolha…</option>}
      {grupos.map((g) => {
        const lista = cats.filter((c) => c.section === g && (c.isActive || c.id === value));
        return lista.length ? <optgroup key={g} label={FINANCE_SECTION_LABEL[g]}>{lista.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? '' : ' (desativada)'}</option>)}</optgroup> : null;
      })}
    </select>
  );
}

/** Fornecedor com "cadastrar novo" no próprio seletor. */
export function SelectFornecedor({ sups, value, onChange }: { sups: Config['suppliers']; value: string; onChange: (id: string) => void }) {
  const [novo, setNovo] = useState(false);
  return (
    <>
      <select className={inputCls} value={value} onChange={(e) => (e.target.value === '__novo' ? setNovo(true) : onChange(e.target.value))}>
        <option value="">Nenhum</option>
        {sups.filter((f) => f.isActive || f.id === value).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        <option value="__novo">＋ Cadastrar novo…</option>
      </select>
      {novo && <FornecedorModal item={null} onClose={(id) => { setNovo(false); if (id) onChange(id); }} />}
    </>
  );
}

export function SelectMetodo({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {FINANCE_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{FINANCE_PAYMENT_METHOD_LABEL[m]}</option>)}
    </select>
  );
}

export function Busca({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
      <input className={cn(inputCls, 'h-9 py-0 pl-8 w-52')} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Buscar cliente" />
    </div>
  );
}

/** Também abre de dentro do lançamento ("cadastrar novo"): devolve o id criado no `onClose`. */
export function FornecedorModal({ item, onClose }: { item: Config['suppliers'][number] | null; onClose: (createdId?: string) => void }) {
  const w = useClosingWrite();
  const [f, setF] = useState({ name: item?.name ?? '', document: formatDoc(item?.document ?? ''), pixKey: item?.pixKey ?? '', notes: item?.notes ?? '', isActive: item?.isActive ?? true });
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    // aberto de dentro de outro formulário (portal): o submit não pode subir até o de fora
    e.stopPropagation();
    if (f.document && !isValidCpfCnpj(f.document)) return toast.warn('CPF/CNPJ inválido');
    try {
      const r = (await w.mutateAsync(item ? { path: `suppliers/${item.id}`, method: 'PUT', body: f } : { path: 'suppliers', body: f })) as { saved?: string };
      onClose(r.saved);
    } catch (err) { toast.err(err); }
  }
  const remover = () => {
    if (!item || !confirm('Excluir este fornecedor? Se já tiver lançamentos, ele só é desativado.')) return;
    w.mutateAsync({ path: `suppliers/${item.id}`, method: 'DELETE' }).then(() => onClose(), toast.err);
  };
  return createPortal(
    <Modal open onClose={() => onClose()} title={item ? 'Editar fornecedor' : 'Novo fornecedor'} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <Field label="Nome"><input className={inputCls} value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Contabilidade Silva, Oracle, Receita Federal" required autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="CPF / CNPJ"><input className={cn(inputCls, 'tnum')} inputMode="numeric" value={f.document} maxLength={18} placeholder="Opcional" onChange={(e) => setF({ ...f, document: formatDoc(e.target.value) })} /></Field>
          <Field label="Chave Pix"><input className={inputCls} value={f.pixKey} maxLength={120} placeholder="Opcional" onChange={(e) => setF({ ...f, pixKey: e.target.value })} /></Field>
        </div>
        <Field label="Observações"><textarea className={cn(inputCls, 'min-h-[50px]')} value={f.notes} maxLength={1000} placeholder="Opcional" onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Ativo</label>}
        <div className="flex items-center gap-2">
          {item && <Button type="button" variant="ghost" className="text-danger" icon={<Trash2 size={14} />} onClick={remover}>Excluir</Button>}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={() => onClose()}>Cancelar</Button>
          <Button type="submit" loading={w.isPending}>Salvar</Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

export function Kpi({ icon, label, value, sub, tone }: { icon: React.ReactNode; label: string; value: string; sub?: string; tone?: 'ok' | 'warn' | 'danger' }) {
  return (
    <div className="rounded-2xl bg-panel border border-line p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted">{icon}{label}</div>
      <div className={cn('text-xl font-semibold tnum mt-1', tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'danger' ? 'text-danger' : 'text-ink')}>{value}</div>
      {sub && <div className="text-xs text-faint mt-0.5">{sub}</div>}
    </div>
  );
}
