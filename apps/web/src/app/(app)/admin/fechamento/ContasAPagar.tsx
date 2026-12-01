'use client';
import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Receipt, Landmark, Check, MessageCircle, ExternalLink, Copy, Search, Ban, Users, CalendarClock } from 'lucide-react';
import { FINANCE_SECTION_LABEL, type FinanceSection } from '@atendo/shared';
import { cn } from '@/lib/utils';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { DateInput } from '@/components/ui/DatePicker';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useClosingWrite, useOverdue, usePayables, useUpdateTenant, type FinanceEntryRow, type ReceivableRow } from '@/lib/hooks';
import { Busca, Detalhe, Kpi, SAIDAS, aba, barra, brl, dataBR, hojeSP } from './fechamento-utils';
import { PagarModal } from './Lancamentos';

const diasAte = (ymd: string) => Math.round((Date.parse(`${ymd}T12:00:00Z`) - Date.parse(`${hojeSP()}T12:00:00Z`)) / 86_400_000);

const ORIGEM: Record<ReceivableRow['origin'], string> = { asaas: 'Pix (Asaas)', stripe: 'Cartão (Stripe)', manual: 'Por fora', ativacao: 'Ativação' };

const SITUACAO: Record<ReceivableRow['status'], [string, string]> = { paid: ['Recebido', 'bg-ok-soft text-ok'], open: ['A vencer', 'bg-field text-muted'], overdue: ['Atrasado', 'bg-danger-soft text-danger-ink'] };

const ASSINATURA: Record<string, string> = { active: 'Ativa', past_due: 'Pendente', suspended: 'Suspensa', trialing: 'Teste', canceled: 'Cancelada' };

const filtroCls = cn(inputCls, 'h-9 py-0 w-auto');

export function ContasAPagar() {
  const q = usePayables();
  const [faixa, setFaixa] = useState<'all' | 'overdue' | '7' | '30'>('all');
  const [busca, setBusca] = useState('');
  const [secao, setSecao] = useState<'' | FinanceSection>('');
  const [pagando, setPagando] = useState<FinanceEntryRow | null>(null);
  const todas = q.data ?? [];
  const rows = todas.filter((e) => {
    const d = diasAte(e.date);
    return (faixa === 'all' || (faixa === 'overdue' ? d < 0 : d >= 0 && d <= Number(faixa)))
      && (!secao || e.section === secao)
      && (!busca || `${e.description} ${e.supplier ?? ''} ${e.categoryName}`.toLowerCase().includes(busca.toLowerCase()));
  });
  const soma = (l: FinanceEntryRow[]) => l.reduce((s, e) => s + e.amount, 0);
  const vencidas = todas.filter((e) => diasAte(e.date) < 0);
  const semana = todas.filter((e) => { const d = diasAte(e.date); return d >= 0 && d <= 7; });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi icon={<AlertTriangle size={16} />} label="Vencidas" value={brl(soma(vencidas))} sub={`${vencidas.length} conta${vencidas.length === 1 ? '' : 's'}`} tone={vencidas.length ? 'danger' : 'ok'} />
        <Kpi icon={<CalendarClock size={16} />} label="Vencem em 7 dias" value={brl(soma(semana))} sub={`${semana.length} conta${semana.length === 1 ? '' : 's'}`} tone={semana.length ? 'warn' : undefined} />
        <Kpi icon={<Landmark size={16} />} label="Total em aberto" value={brl(soma(todas))} sub="inclui parcelas futuras" />
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <div className={barra}>
          {([['all', 'Todas'], ['overdue', 'Vencidas'], ['7', 'Próx. 7 dias'], ['30', 'Próx. 30 dias']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFaixa(k)} className={aba(faixa === k)}>{l}</button>
          ))}
        </div>
        <select className={filtroCls} value={secao} onChange={(e) => setSecao(e.target.value as typeof secao)} aria-label="Grupo">
          <option value="">Todos os grupos</option>
          {SAIDAS.map((x) => <option key={x} value={x}>{FINANCE_SECTION_LABEL[x]}</option>)}
        </select>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input className={cn(inputCls, 'h-9 py-0 pl-8 w-56')} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conta ou fornecedor" />
        </div>
      </div>
      {q.isLoading ? <SkeletonRows rows={5} /> : (
        <div className="rounded-2xl bg-panel border border-line overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-field text-left text-xs text-muted uppercase tracking-wide"><tr><th className="px-4 py-2.5">Vencimento</th><th className="px-3 py-2.5">Conta</th><th className="px-3 py-2.5">Categoria</th><th className="px-3 py-2.5 text-right">Valor</th><th className="px-4 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-line">
              {!rows.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">{todas.length ? 'Nada neste filtro.' : 'Nenhuma conta em aberto. 🎉'}</td></tr>}
              {rows.map((e) => {
                const d = diasAte(e.date);
                return (
                  <tr key={e.id}>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span className="tnum">{dataBR(e.date)}</span>
                      <div className={cn('text-[11px]', d < 0 ? 'text-danger-ink font-medium' : d <= 3 ? 'text-warn-ink' : 'text-faint')}>{d < 0 ? `vencida há ${-d} dia${d === -1 ? '' : 's'}` : d === 0 ? 'vence hoje' : `em ${d} dia${d === 1 ? '' : 's'}`}</div>
                    </td>
                    <td className="px-3 py-2 min-w-[14rem]"><span className="text-ink">{e.description}</span><Detalhe e={e} comMes /></td>
                    <td className="px-3 py-2 text-xs text-muted whitespace-nowrap">{e.categoryName}<div className="text-[10px] text-faint">{FINANCE_SECTION_LABEL[e.section]}</div></td>
                    <td className="px-3 py-2 text-right tnum whitespace-nowrap font-medium">{brl(e.amount)}</td>
                    <td className="px-4 py-2 text-right"><Button size="sm" variant="success" icon={<Check size={12} />} onClick={() => setPagando(e)}>Pagar</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-faint">Pagar aqui tira do caixa no dia escolhido. O fechamento não muda: a conta já foi descontada no mês a que pertence. Para lançar uma conta nova, use “Lançar saída” na aba Mês.</p>
      {pagando && <PagarModal entry={pagando} onClose={() => setPagando(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- recebíveis / atraso

/** Mensagem pronta para cobrar no WhatsApp do responsável (abre no WhatsApp de quem clicou). */
function linkWhatsApp(r: ReceivableRow) {
  const d = (r.contact.phone ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  const tel = d.length <= 11 ? `55${d}` : d;
  const quem = r.contact.name?.trim().split(/\s+/)[0];
  const texto = `Olá${quem ? `, ${quem}` : ''}! Tudo bem? A mensalidade de ${brl(r.amount)} com vencimento em ${dataBR(r.dueDate)} consta em aberto.${r.hostedUrl ? ` Para pagar: ${r.hostedUrl}` : ''} Qualquer dúvida, estamos à disposição.`;
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
}

export function TabelaRecebiveis({ rows, onReceber, vazio, comAtraso, onSuspender }: { rows: ReceivableRow[]; onReceber?: (r: ReceivableRow) => void; vazio: string; comAtraso?: boolean; onSuspender?: (r: ReceivableRow) => void }) {
  const head = ['Cliente', 'Origem', 'Vencimento', ...(comAtraso ? ['Atraso', 'Assinatura'] : []), 'Valor', 'Situação', ''];
  return (
    <div className="rounded-2xl bg-panel border border-line overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-field text-left text-xs text-muted uppercase tracking-wide"><tr>{head.map((h, i) => <th key={i} className="px-4 py-2.5 whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {!rows.length && <tr><td colSpan={head.length} className="px-4 py-6 text-center text-muted">{vazio}</td></tr>}
          {rows.map((r) => {
            const wa = r.status !== 'paid' ? linkWhatsApp(r) : null;
            return (
              <tr key={r.key}>
                <td className="px-4 py-2.5">
                  <Link href={`/clientes?busca=${encodeURIComponent(r.tenant)}`} className="text-ink hover:text-accent-ink hover:underline">{r.tenant}</Link>
                  {(r.contact.name || r.contact.phone) && <div className="text-[11px] text-faint">{[r.contact.name, r.contact.phone].filter(Boolean).join(' · ')}</div>}
                </td>
                <td className="px-4 py-2.5 text-xs text-muted whitespace-nowrap">{ORIGEM[r.origin]}</td>
                <td className="px-4 py-2.5 tnum whitespace-nowrap">{dataBR(r.dueDate)}</td>
                {comAtraso && <td className={cn('px-4 py-2.5 tnum whitespace-nowrap', r.daysLate > 30 ? 'text-danger-ink font-medium' : r.daysLate > 7 ? 'text-warn-ink' : '')}>{r.daysLate} dia{r.daysLate === 1 ? '' : 's'}</td>}
                {comAtraso && <td className="px-4 py-2.5 text-xs whitespace-nowrap">{r.subscriptionStatus ? ASSINATURA[r.subscriptionStatus] ?? r.subscriptionStatus : '—'}</td>}
                <td className="px-4 py-2.5 tnum whitespace-nowrap font-medium">{brl(r.amount)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <span className={cn('text-[11px] rounded-full px-2 py-0.5', SITUACAO[r.status][1])}>{SITUACAO[r.status][0]}</span>
                  {r.paidAt && <span className="text-[11px] text-faint ml-1">{dataBR(r.paidAt)}</span>}
                  {!comAtraso && r.status === 'overdue' && r.daysLate > 0 && <span className="text-[11px] text-danger-ink ml-1">{r.daysLate}d</span>}
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {wa && <a href={wa} target="_blank" rel="noreferrer" className="inline-flex p-1.5 text-faint hover:text-ok" title="Cobrar no WhatsApp"><MessageCircle size={15} /></a>}
                  {r.hostedUrl && r.status !== 'paid' && (
                    <button type="button" className="p-1.5 text-faint hover:text-ink" title="Copiar link de pagamento" onClick={() => navigator.clipboard.writeText(r.hostedUrl!).then(() => toast.ok('Link copiado'), toast.err)}><Copy size={15} /></button>
                  )}
                  {r.hostedUrl && <a href={r.hostedUrl} target="_blank" rel="noreferrer" className="inline-flex p-1.5 text-faint hover:text-ink" title="Abrir cobrança"><ExternalLink size={15} /></a>}
                  {onSuspender && r.subscriptionStatus && r.subscriptionStatus !== 'suspended' && (
                    <button type="button" className="p-1.5 text-faint hover:text-danger" title="Suspender o envio do cliente" onClick={() => onSuspender(r)}><Ban size={15} /></button>
                  )}
                  {onReceber && r.canReceive && r.status !== 'paid' && <Button size="sm" variant="success" className="ml-1" icon={<Check size={12} />} onClick={() => onReceber(r)}>Recebi</Button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ReceberModal({ row, onClose }: { row: ReceivableRow; onClose: () => void }) {
  const w = useClosingWrite();
  const [valor, setValor] = useState(row.amount);
  const [data, setData] = useState(hojeSP());
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = (await w.mutateAsync({ path: `receive/${row.tenantId}`, body: { amount: valor, date: data } })) as { nextDue: string };
      toast.ok(`Recebimento registrado — próximo vencimento ${dataBR(r.nextDue)}`);
      onClose();
    } catch (err) { toast.err(err); }
  }
  return (
    <Modal open onClose={onClose} title={`Recebi de ${row.tenant}`} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <p className="text-sm text-muted">Mensalidade com vencimento em {dataBR(row.dueDate)}. Entra no caixa do dia escolhido e o vencimento do cliente anda um ciclo (a assinatura volta a ficar ativa).</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor recebido"><MoneyInput value={valor} onChange={(v) => setValor(v ?? 0)} aria-label="Valor recebido" /></Field>
          <Field label="Recebido em"><DateInput value={data} max={hojeSP()} onChange={setData} aria-label="Recebido em" /></Field>
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button><Button type="submit" variant="success" loading={w.isPending}>Registrar</Button></div>
      </form>
    </Modal>
  );
}

export function EmAtraso() {
  const q = useOverdue();
  const update = useUpdateTenant();
  const [busca, setBusca] = useState('');
  const [origem, setOrigem] = useState<'' | ReceivableRow['origin']>('');
  const [faixa, setFaixa] = useState<'' | '7' | '30' | '30+'>('');
  const [recebendo, setRecebendo] = useState<ReceivableRow | null>(null);
  const rows = (q.data ?? []).filter((r) =>
    (!busca || r.tenant.toLowerCase().includes(busca.toLowerCase())) && (!origem || r.origin === origem)
    && (!faixa || (faixa === '7' ? r.daysLate <= 7 : faixa === '30' ? r.daysLate > 7 && r.daysLate <= 30 : r.daysLate > 30)));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const clientes = new Set(rows.map((r) => r.tenantId)).size;
  const suspender = (r: ReceivableRow) => {
    if (!confirm(`Suspender ${r.tenant}? O envio de mensagens é bloqueado (o recebimento continua). Volta ao pagar ou ao mudar a assinatura em Clientes.`)) return;
    update.mutateAsync({ id: r.tenantId, subscriptionStatus: 'suspended' }).then(() => { toast.ok('Cliente suspenso'); void q.refetch(); }, toast.err);
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi icon={<AlertTriangle size={16} />} label="Total em atraso" value={brl(total)} tone={total > 0 ? 'danger' : 'ok'} />
        <Kpi icon={<Users size={16} />} label="Clientes devendo" value={String(clientes)} />
        <Kpi icon={<Receipt size={16} />} label="Mais de 30 dias" value={brl(rows.filter((r) => r.daysLate > 30).reduce((s, r) => s + r.amount, 0))} sub="candidatos a suspensão" />
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Busca value={busca} onChange={setBusca} />
        <select className={filtroCls} value={origem} onChange={(e) => setOrigem(e.target.value as typeof origem)} aria-label="Origem">
          <option value="">Todas as origens</option>
          {Object.entries(ORIGEM).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className={filtroCls} value={faixa} onChange={(e) => setFaixa(e.target.value as typeof faixa)} aria-label="Atraso">
          <option value="">Qualquer atraso</option>
          <option value="7">Até 7 dias</option>
          <option value="30">8 a 30 dias</option>
          <option value="30+">Mais de 30 dias</option>
        </select>
      </div>
      {q.isLoading ? <SkeletonRows rows={5} /> : (
        <TabelaRecebiveis rows={rows} comAtraso onReceber={setRecebendo} onSuspender={suspender} vazio="Ninguém em atraso. 🎉" />
      )}
      <p className="text-[11px] text-faint">Cobrança pelo Asaas/Stripe dá baixa sozinha quando o cliente paga. “Recebi” é para quem paga por fora (sem gateway): registra no caixa e o vencimento anda.</p>
      {recebendo && <ReceberModal row={recebendo} onClose={() => { setRecebendo(null); void q.refetch(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- cadastros
