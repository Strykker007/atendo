'use client';
import { useState } from 'react';
import { Pencil, Trash2, Check, Undo2 } from 'lucide-react';
import { FINANCE_SECTION_LABEL, type FinanceSection } from '@atendo/shared';
import { cn } from '@/lib/utils';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { DateInput, MonthPicker } from '@/components/ui/DatePicker';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useClosingConfig, useClosingWrite, useTenants, type FinanceEntryRow, type PayoutRow } from '@/lib/hooks';
import { Detalhe, Fixo, SAIDAS, SelectCategoria, SelectFornecedor, SelectMetodo, aba, barra, brl, dataBR, hojeSP, mesAtual, nomeMes } from './fechamento-utils';

const PAGTO: Record<FinanceEntryRow['status'], [string, string, string]> = {
  paid: ['Pago', 'Recebido', 'bg-ok-soft text-ok'],
  open: ['A pagar', 'A receber', 'bg-field text-muted'],
  overdue: ['Vencido', 'Atrasado', 'bg-danger-soft text-danger-ink'],
};

function Selo({ e }: { e: FinanceEntryRow }) {
  const [saida, entrada, cls] = PAGTO[e.status];
  return <span className={cn('text-[11px] rounded-full px-2 py-0.5 whitespace-nowrap', cls)}>{e.kind === 'income' ? entrada : saida}{e.paidAt && ` ${dataBR(e.paidAt).slice(0, 5)}`}</span>;
}

export function Lancamentos({ entries, travado, onEditar, onPagar }: { entries: FinanceEntryRow[]; travado: boolean; onEditar: (e: FinanceEntryRow) => void; onPagar: (e: FinanceEntryRow) => void }) {
  const w = useClosingWrite();
  const [secao, setSecao] = useState<'all' | FinanceSection>('all');
  const [situ, setSitu] = useState<'all' | 'paid' | 'pending'>('all');
  if (!entries.length) return <p className="rounded-2xl bg-panel border border-line px-4 py-6 text-center text-sm text-muted">Nenhum lançamento. Cadastre impostos, custos fixos e a folha em <b>Cadastros</b> — eles entram sozinhos todo mês.</p>;
  const temSecao = (x: FinanceSection) => entries.some((e) => e.section === x);
  const rows = entries.filter((e) => (secao === 'all' || e.section === secao) && (situ === 'all' || (situ === 'paid' ? !!e.paidAt : !e.paidAt)));
  const ativos = rows.filter((e) => !e.skipped);
  const total = ativos.reduce((s, e) => s + (e.kind === 'income' ? e.amount : -e.amount), 0);
  const excluir = (e: FinanceEntryRow) => {
    if (e.recurringId || e.taxRuleId) {
      if (confirm(`${e.recurringId ? 'Este custo fixo' : 'Este imposto'} não houve neste mês? Ele fica riscado (os outros meses não mudam).`)) w.mutateAsync({ path: `entries/${e.id}`, method: 'DELETE' }).catch(toast.err);
      return;
    }
    if (e.installmentGroup && confirm(`Excluir também as parcelas seguintes ainda em aberto de "${e.description.replace(/ \(\d+\/\d+\)$/, '')}"?\n\nOK = esta e as seguintes · Cancelar = escolher só esta`)) {
      w.mutateAsync({ path: `entries/${e.id}?all=1`, method: 'DELETE' }).catch(toast.err);
      return;
    }
    if (confirm('Excluir este lançamento?')) w.mutateAsync({ path: `entries/${e.id}`, method: 'DELETE' }).catch(toast.err);
  };
  const chip = aba;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <div className={barra}>
          <button className={chip(secao === 'all')} onClick={() => setSecao('all')}>Tudo</button>
          {(['revenue', ...SAIDAS] as FinanceSection[]).filter(temSecao).map((x) => <button key={x} className={chip(secao === x)} onClick={() => setSecao(x)}>{FINANCE_SECTION_LABEL[x]}</button>)}
        </div>
        <div className={barra}>
          {([['all', 'Todos'], ['pending', 'Em aberto'], ['paid', 'Pagos']] as const).map(([k, l]) => <button key={k} className={chip(situ === k)} onClick={() => setSitu(k)}>{l}</button>)}
        </div>
        <span className="ml-auto text-muted">Saldo do filtro: <b className={cn('tnum', total < 0 ? 'text-danger-ink' : 'text-ok')}>{brl(total)}</b></span>
      </div>
      <div className="rounded-2xl bg-panel border border-line overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-field text-left text-xs text-muted uppercase tracking-wide"><tr><th className="px-4 py-2.5">Venc.</th><th className="px-3 py-2.5">Descrição</th><th className="px-3 py-2.5">Categoria</th><th className="px-3 py-2.5 text-right">Valor</th><th className="px-3 py-2.5">Situação</th><th className="px-4 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-line">
            {!rows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">Nada neste filtro.</td></tr>}
            {rows.map((e) => (
              <tr key={e.id} className={cn(e.skipped && 'opacity-50')}>
                <td className={cn('px-4 py-2 whitespace-nowrap tnum', e.skipped && 'line-through')}>{dataBR(e.date)}</td>
                <td className="px-3 py-2 min-w-[14rem]">
                  <span className={cn('text-ink', e.skipped && 'line-through')}>{e.description}</span>
                  <Detalhe e={e} />
                </td>
                <td className="px-3 py-2 text-xs text-muted whitespace-nowrap">{e.categoryName}<div className="text-[10px] text-faint">{FINANCE_SECTION_LABEL[e.section]}</div></td>
                <td className={cn('px-3 py-2 text-right tnum whitespace-nowrap', e.kind === 'income' ? 'text-ok' : 'text-ink', e.skipped && 'line-through')}>{e.kind === 'income' ? '+' : '−'}{brl(e.amount)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{e.skipped ? <span className="text-[11px] text-muted">Não houve</span> : <Selo e={e} />}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {!e.skipped && !e.paidAt && <Button size="sm" variant="success" icon={<Check size={12} />} onClick={() => onPagar(e)}>{e.kind === 'income' ? 'Recebi' : 'Pagar'}</Button>}
                  {!e.skipped && e.paidAt && (
                    <button type="button" className="text-faint hover:text-ink p-1" title="Desfazer a baixa (volta a ficar em aberto)"
                      onClick={() => confirm('Desfazer a baixa? O lançamento volta a ficar em aberto e sai do caixa.') && w.mutateAsync({ path: `entries/${e.id}/pay`, body: { date: null } }).catch(toast.err)}><Undo2 size={14} /></button>
                  )}
                  {!travado && !e.skipped && <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => onEditar(e)}><Pencil size={14} /></button>}
                  {!travado && (e.skipped
                    ? <button type="button" className="text-faint hover:text-ink p-1" title="Voltar a contar" onClick={() => w.mutateAsync({ path: `entries/${e.id}`, method: 'PATCH', body: { skipped: false } }).catch(toast.err)}><Undo2 size={14} /></button>
                    : <button type="button" className="text-faint hover:text-danger p-1" title={e.recurringId || e.taxRuleId ? 'Não houve neste mês' : 'Excluir'} onClick={() => excluir(e)}><Trash2 size={14} /></button>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- seletores

const PARCELAS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36, 48, 60];

/**
 * Lançamento completo: tipo, categoria, fornecedor, valor (ou parcelas), vencimento, competência,
 * situação (pago em / em aberto), forma de pagamento, nº do documento e observações.
 */
export function LancamentoModal({ entry, tipo, periodo, onClose }: { entry: FinanceEntryRow | null; tipo: 'income' | 'expense'; periodo: string; onClose: () => void }) {
  const cfg = useClosingConfig();
  const w = useClosingWrite();
  const hoje = hojeSP();
  const dataInicial = entry?.date ?? (hoje.startsWith(periodo) ? hoje : `${periodo}-${periodo < mesAtual() ? '28' : '01'}`);
  const [kind, setKind] = useState<'income' | 'expense'>(entry?.kind ?? tipo);
  const [f, setF] = useState({
    category: entry?.category ?? '', description: entry?.description ?? '', amount: entry?.amount ?? 0, date: dataInicial,
    period: entry?.period ?? periodo, supplierId: entry?.supplierId ?? '', tenantId: entry?.tenantId ?? '', paymentMethod: entry?.paymentMethod ?? '',
    documentNumber: entry?.documentNumber ?? '', notes: entry?.notes ?? '', installments: 1,
  });
  // pago? entrada nasce recebida; saída com vencimento até hoje nasce paga
  const [pago, setPago] = useState(entry ? !!entry.paidAt : tipo === 'income' || dataInicial <= hoje);
  const [pagoEm, setPagoEm] = useState(entry?.paidAt ?? (dataInicial <= hoje ? dataInicial : hoje));
  const [competenciaManual, setCompetenciaManual] = useState(!!entry && entry.period !== entry.date.slice(0, 7));
  const set = (p: Partial<typeof f>) => setF((v) => ({ ...v, ...p }));
  const fixoOuImposto = !!(entry?.recurringId || entry?.taxRuleId);
  const entrada = kind === 'income';
  // entrada de cliente do sistema: liga o recebimento à conta dele (aparece nas mensalidades do mês)
  const clientes = useTenants(entrada);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!f.category) return toast.warn('Escolha a categoria');
    if (!f.description.trim() || f.amount <= 0) return toast.warn('Preencha descrição e valor');
    const body = {
      category: f.category, description: f.description, amount: f.amount, date: f.date,
      period: competenciaManual ? f.period : f.date.slice(0, 7),
      paidAt: pago ? pagoEm : null, paymentMethod: f.paymentMethod || null, supplierId: entrada ? null : f.supplierId || null,
      tenantId: entrada ? f.tenantId || null : null,
      documentNumber: f.documentNumber || null, notes: f.notes || null,
      ...(!entry && f.installments > 1 && { installments: f.installments }),
    };
    try {
      if (entry) await w.mutateAsync({ path: `entries/${entry.id}`, method: 'PATCH', body: fixoOuImposto ? { ...body, period: undefined } : body });
      else await w.mutateAsync({ path: 'entries', body });
      toast.ok(!entry && f.installments > 1 ? `${f.installments} parcelas lançadas` : 'Lançamento salvo');
      onClose();
    } catch (err) { toast.err(err); }
  }

  return (
    <Modal open onClose={onClose} title={entry ? 'Editar lançamento' : entrada ? 'Nova entrada' : 'Nova saída'} width="max-w-2xl">
      {!cfg.data ? <SkeletonRows rows={5} /> : (
        <form onSubmit={salvar} className="space-y-4">
          {!entry && (
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-field p-1 text-sm">
              {([['expense', 'Saída'], ['income', 'Entrada']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => { setKind(k); set({ category: '' }); if (k === 'income') setPago(true); }}
                  className={cn('h-8 rounded-md font-medium', kind === k ? 'bg-panel shadow-sm text-ink' : 'text-muted hover:text-ink')}>{l}</button>
              ))}
            </div>
          )}
          {entry?.taxRuleId && (
            <p className="text-xs rounded-lg bg-field text-muted px-3 py-2">Imposto automático, calculado sobre o que entrou no mês. {entry.amountLocked ? 'O valor foi corrigido à mão (guia): não recalcula mais.' : 'Se a guia vier com outro valor, corrija aqui — a partir daí ele não recalcula mais.'}</p>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Categoria">
              <SelectCategoria cats={cfg.data.categories} value={f.category} onChange={(category) => set({ category })} kind={kind} />
            </Field>
            {entrada ? (
              <Field label="Cliente">
                <select className={inputCls} value={f.tenantId} onChange={(e) => set({ tenantId: e.target.value })}>
                  <option value="">Não é cliente do sistema</option>
                  {(clientes.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).map((t) => <option key={t.id} value={t.id}>{t.name}{!t.isActive ? ' (desativado)' : ''}</option>)}
                </select>
              </Field>
            ) : (
              <Field label="Fornecedor / favorecido">
                <SelectFornecedor sups={cfg.data.suppliers} value={f.supplierId} onChange={(supplierId) => set({ supplierId })} />
              </Field>
            )}
          </div>
          <Field label="Descrição">
            <input className={inputCls} value={f.description} maxLength={160} onChange={(e) => set({ description: e.target.value })}
              placeholder={entrada ? 'Ex.: Consultoria para cliente X' : 'Ex.: DAS de outubro, Servidor Oracle, Notebook'} autoFocus={!entry} />
          </Field>

          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={f.installments > 1 ? 'Valor da parcela' : 'Valor'}><MoneyInput value={f.amount} onChange={(v) => set({ amount: v ?? 0 })} aria-label="Valor" /></Field>
            <Field label="Parcelas">
              {!entry && !entrada ? (
                <select className={inputCls} value={f.installments} onChange={(e) => set({ installments: Number(e.target.value) })}>
                  {PARCELAS.map((n) => <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}x`}</option>)}
                </select>
              ) : <Fixo>{entry?.installmentTotal ? `${entry.installmentNo} de ${entry.installmentTotal}` : 'À vista'}</Fixo>}
            </Field>
            <Field label={entrada ? 'Data' : f.installments > 1 ? '1º vencimento' : 'Vencimento'}>
              <DateInput value={f.date} onChange={(date) => { set({ date }); if (!pago || pagoEm > hoje) setPagoEm(date <= hoje ? date : hoje); }} aria-label="Vencimento" />
            </Field>
          </div>

          {f.installments > 1 && <p className="-mt-2 text-[11px] text-faint">Total {brl(f.amount * f.installments)} em {f.installments} parcelas, uma por mês.</p>}

          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Situação">
              <select className={inputCls} value={pago ? 'pago' : 'aberto'} onChange={(e) => setPago(e.target.value === 'pago')}>
                <option value="pago">{entrada ? 'Já recebi' : 'Já paguei'}</option>
                <option value="aberto">{entrada ? 'A receber' : 'Em aberto (a pagar)'}</option>
              </select>
            </Field>
            <Field label={entrada ? 'Recebido em' : f.installments > 1 ? '1ª parcela paga em' : 'Pago em'}>
              {pago ? <DateInput value={pagoEm} max={hoje} onChange={setPagoEm} aria-label="Pago em" /> : <Fixo>—</Fixo>}
            </Field>
            <Field label="Forma de pagamento"><SelectMetodo value={f.paymentMethod} onChange={(paymentMethod) => set({ paymentMethod })} /></Field>
          </div>
          {f.installments > 1 && pago && <p className="-mt-2 text-[11px] text-faint">Só a 1ª parcela fica paga; as outras entram em Contas a pagar.</p>}

          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Nº da nota / guia / boleto"><input className={inputCls} value={f.documentNumber} maxLength={80} placeholder="Opcional" onChange={(e) => set({ documentNumber: e.target.value })} /></Field>
            <Field label="Conta no fechamento de">
              {competenciaManual && !fixoOuImposto
                ? <MonthPicker block value={f.period} onChange={(p) => set({ period: p })} />
                : (
                  <Fixo>
                    <span className="flex-1 capitalize text-ink">{nomeMes(fixoOuImposto ? entry!.period : f.date.slice(0, 7))}</span>
                    {!fixoOuImposto && <button type="button" className="text-xs font-medium text-accent-ink hover:underline" onClick={() => { set({ period: f.date.slice(0, 7) }); setCompetenciaManual(true); }}>mudar</button>}
                  </Fixo>
                )}
            </Field>
          </div>
          <p className="-mt-2 text-[11px] text-faint">
            {fixoOuImposto ? 'Fixo e imposto automático ficam no mês deles.' : <>Mês da competência: a guia de outubro que vence em novembro conta em outubro.{competenciaManual && <> <button type="button" className="text-accent-ink hover:underline" onClick={() => setCompetenciaManual(false)}>Usar o mês do vencimento</button></>}</>}
          </p>
          <Field label="Observações"><textarea className={cn(inputCls, 'min-h-[60px]')} value={f.notes} maxLength={1000} placeholder="Opcional" onChange={(e) => set({ notes: e.target.value })} /></Field>

          {entrada && !entry && <p className="text-[11px] text-faint">Mensalidade de cliente que pagou por fora se registra na linha dele (botão “Recebi” em Mensalidades), para o vencimento andar.</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button><Button type="submit" loading={w.isPending}>Salvar</Button></div>
        </form>
      )}
    </Modal>
  );
}

/** Baixa de uma conta: dia, valor pago (juros, guia diferente) e forma. */
export function PagarModal({ entry, onClose }: { entry: FinanceEntryRow; onClose: () => void }) {
  const w = useClosingWrite();
  const hoje = hojeSP();
  const [data, setData] = useState(entry.date <= hoje ? entry.date : hoje);
  const [valor, setValor] = useState(entry.amount);
  const [forma, setForma] = useState(entry.paymentMethod ?? '');
  const entrada = entry.kind === 'income';
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await w.mutateAsync({ path: `entries/${entry.id}/pay`, body: { date: data, amount: valor, paymentMethod: forma || null } });
      toast.ok(entrada ? 'Recebimento registrado' : 'Pagamento registrado');
      onClose();
    } catch (err) { toast.err(err); }
  }
  return (
    <Modal open onClose={onClose} title={entrada ? 'Registrar recebimento' : 'Registrar pagamento'} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <div className="rounded-lg bg-field px-3 py-2 text-sm">
          <p className="text-ink font-medium">{entry.description}</p>
          <p className="text-xs text-muted">{entry.categoryName}{entry.supplier && ` · ${entry.supplier}`} · vence {dataBR(entry.date)} · conta em {nomeMes(entry.period)}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={entrada ? 'Recebido em' : 'Pago em'}><DateInput value={data} max={hoje} onChange={setData} aria-label="Pago em" /></Field>
          <Field label="Valor pago" hint={valor !== entry.amount ? `Lançado: ${brl(entry.amount)}` : undefined}><MoneyInput value={valor} onChange={(v) => setValor(v ?? 0)} aria-label="Valor pago" /></Field>
        </div>
        <Field label="Forma de pagamento"><SelectMetodo value={forma} onChange={setForma} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button><Button type="submit" variant="success" loading={w.isPending}>Confirmar</Button></div>
      </form>
    </Modal>
  );
}

/** Parte do sócio no mês fechado: quando ele recebeu (muda a data ou desfaz se já marcado). */
export function PagarSocioModal({ periodo, payout, onClose }: { periodo: string; payout: PayoutRow; onClose: () => void }) {
  const w = useClosingWrite();
  const hoje = hojeSP();
  const [data, setData] = useState(payout.paidAt ?? hoje);
  const enviar = (paid: boolean) => w.mutateAsync({ path: `month/${periodo}/payouts/${payout.partnerId}`, method: 'PUT', body: paid ? { paid, date: data } : { paid } });
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await enviar(true);
      toast.ok(`Pagamento de ${payout.name} registrado`);
      onClose();
    } catch (err) { toast.err(err); }
  }
  async function desfazer() {
    try {
      await enviar(false);
      toast.ok('Pagamento desmarcado');
      onClose();
    } catch (err) { toast.err(err); }
  }
  return (
    <Modal open onClose={onClose} title={payout.paidAt ? 'Pagamento do sócio' : 'Registrar pagamento do sócio'} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <div className="rounded-lg bg-field px-3 py-2 text-sm">
          <p className="text-ink font-medium">{payout.name} <span className="text-xs text-muted font-normal">{payout.percent.toLocaleString('pt-BR')}%</span></p>
          <p className="text-xs text-muted">Parte de {nomeMes(periodo)} · <b className="tnum">{brl(payout.amount)}</b>{payout.pixKey && ` · Pix: ${payout.pixKey}`}</p>
        </div>
        <Field label="Pago em" hint="Sai do caixa nesse dia."><DateInput value={data} min={`${periodo}-01`} max={hoje} onChange={setData} aria-label="Pago em" /></Field>
        <div className="flex items-center gap-2">
          {payout.paidAt && <Button type="button" variant="ghost" icon={<Undo2 size={13} />} loading={w.isPending} onClick={desfazer}>Desfazer</Button>}
          <div className="ml-auto flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button><Button type="submit" variant="success" loading={w.isPending}>{payout.paidAt ? 'Salvar' : 'Confirmar'}</Button></div>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- contas a pagar
