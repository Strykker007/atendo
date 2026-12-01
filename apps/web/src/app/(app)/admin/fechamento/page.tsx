'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, Wallet, TrendingUp, AlertTriangle, Receipt, Landmark, Plus, Check, Lock, Unlock, Copy, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PageHeader, PageShell } from '@/components/ui/Page';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { MonthPicker } from '@/components/ui/DatePicker';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useClosingMonth, useClosingWrite, useMe, type FinanceEntryRow, type PayoutRow, type ReceivableRow } from '@/lib/hooks';
import { baixarRelatorioMes } from '@/components/billing/closing-csv';
import { Busca, Conta, Kpi, aba, barra, brl, dataBR, mesAtual, nomeMes } from './fechamento-utils';
import { ContasAPagar, EmAtraso, ReceberModal, TabelaRecebiveis } from './ContasAPagar';
import { LancamentoModal, Lancamentos, PagarModal, PagarSocioModal } from './Lancamentos';
import { Configuracao } from './Configuracao';

/** "01/10 a 31/10" — o intervalo exato que o mês soma */
function intervalo(p: string) {
  const [y, m] = p.split('-').map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  return `01/${String(m).padStart(2, '0')} a ${ultimo}/${String(m).padStart(2, '0')}/${y}`;
}

/** 1º dia do mês seguinte, quando o mês pode ser fechado */
function fechaEm(p: string) {
  const [y, m] = p.split('-').map(Number);
  return new Date(y, m, 1).toLocaleDateString('pt-BR');
}

type Aba = 'mes' | 'pagar' | 'atraso' | 'config';

/**
 * Fechamento financeiro do dono (docs/36-fechamento-financeiro.md): quanto era para entrar, quanto
 * entrou, quem está atrasado, contas a pagar (impostos, custos, despesas, folha) e quanto cada
 * sócio recebe no fechamento do mês.
 */
export default function FechamentoPage() {
  const me = useMe();
  const [abaAtual, setAbaAtual] = useState<Aba>('mes');
  const [periodo, setPeriodo] = useState(mesAtual());
  useEffect(() => {
    const a = new URLSearchParams(window.location.search).get('aba');
    if (a === 'atraso' || a === 'config' || a === 'pagar') setAbaAtual(a);
  }, []);
  if (me.data && !me.data.systemOwner) return <PageShell><p className="text-sm text-muted">Área restrita ao dono do sistema.</p></PageShell>;

  return (
    <PageShell width="max-w-6xl">
      <Link href="/admin" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink mb-2"><ArrowLeft size={14} /> Financeiro</Link>
      <PageHeader title="Fechamento" subtitle="Quanto entrou, quanto saiu, o que falta pagar e receber, e a parte de cada sócio." action={
        <div className="flex items-center gap-1 rounded-lg bg-field p-1 h-10 text-sm overflow-x-auto max-w-full">
          {([['mes', 'Mês'], ['pagar', 'Contas a pagar'], ['atraso', 'Em atraso'], ['config', 'Cadastros']] as [Aba, string][]).map(([t, l]) => (
            <button key={t} onClick={() => setAbaAtual(t)} className={cn('h-8 px-3 rounded-md font-medium whitespace-nowrap', abaAtual === t ? 'bg-panel shadow-sm text-ink' : 'text-muted hover:text-ink')}>{l}</button>
          ))}
        </div>
      } />
      {abaAtual === 'mes' && <Mes periodo={periodo} setPeriodo={setPeriodo} />}
      {abaAtual === 'pagar' && <ContasAPagar />}
      {abaAtual === 'atraso' && <EmAtraso />}
      {abaAtual === 'config' && <Configuracao />}
    </PageShell>
  );
}

// ---------------------------------------------------------------- mês

function Mes({ periodo, setPeriodo }: { periodo: string; setPeriodo: (p: string) => void }) {
  const q = useClosingMonth(periodo);
  const w = useClosingWrite();
  const [lancando, setLancando] = useState<FinanceEntryRow | 'saida' | 'entrada' | null>(null);
  const [pagando, setPagando] = useState<FinanceEntryRow | null>(null);
  const [pagandoSocio, setPagandoSocio] = useState<PayoutRow | null>(null);
  const [recebendo, setRecebendo] = useState<ReceivableRow | null>(null);
  const [filtro, setFiltro] = useState<'todos' | ReceivableRow['status']>('todos');
  const [busca, setBusca] = useState('');
  const d = q.data;
  const s = d?.summary;
  const saidas = s ? (s.taxes ?? 0) + (s.costs ?? 0) + s.expenses + s.payroll + s.prolabore : 0;
  const linhas = useMemo(() => (d?.receivables ?? []).filter((r) => (filtro === 'todos' || r.status === filtro) && (!busca || r.tenant.toLowerCase().includes(busca.toLowerCase()))), [d, filtro, busca]);
  const travado = !!d?.closed;

  const fechar = () => {
    if (!d) return;
    const aberto = d.summary.unpaid ?? 0;
    if (!confirm(`Fechar ${nomeMes(periodo).toUpperCase()} (${intervalo(periodo)})?\n\nResultado: ${brl(d.summary.result)} · A distribuir: ${brl(d.summary.distributable)}${aberto > 0 ? `\n\n${brl(aberto)} em contas deste mês ainda não foram pagas — já estão descontadas do resultado; dá para dar baixa depois de fechar.` : ''}\n\nOs números ficam congelados e os lançamentos desse mês travam. Dá para reabrir se precisar corrigir.`)) return;
    w.mutateAsync({ path: `month/${periodo}/close`, body: {} }).then(() => toast.ok('Mês fechado'), toast.err);
  };
  const reabrir = () => {
    if (!confirm('Reabrir o mês? O fechamento é desfeito (inclusive as marcações de pago dos sócios) e os números voltam a ser calculados.')) return;
    w.mutateAsync({ path: `month/${periodo}/reopen` }).then(() => toast.ok('Mês reaberto'), toast.err);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 flex-wrap">
        <MonthPicker value={periodo} max={mesAtual()} onChange={setPeriodo} />
        {travado && <span className="inline-flex items-center gap-1 text-[11px] rounded-full px-2 py-0.5 bg-ok-soft text-ok"><Lock size={11} /> Fechado em {new Date(d!.closed!.closedAt).toLocaleDateString('pt-BR')}</span>}
        {d?.current && <span className="text-[11px] rounded-full px-2 py-0.5 bg-field text-muted">Mês em andamento — fecha a partir de {fechaEm(periodo)}</span>}
        {/* resumo, sócios, cobranças e lançamentos numa planilha (contador / arquivo) */}
        {d && <Button size="sm" variant="ghost" className="ml-auto" icon={<Download size={14} />} onClick={() => baixarRelatorioMes(d, nomeMes(periodo))}>Baixar relatório do mês</Button>}
      </div>

      {/* no começo do mês, o que se fecha é o mês passado: o aviso leva até ele */}
      {d?.previousOpen && d.previousOpen !== periodo && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft text-warn-ink px-4 py-2.5 text-sm">
          <AlertTriangle size={16} className="shrink-0" />
          <span className="flex-1 min-w-[200px]"><b className="capitalize">{nomeMes(d.previousOpen)}</b> já terminou e ainda não foi fechado.</span>
          <Button size="sm" onClick={() => setPeriodo(d.previousOpen!)}>Ir para {nomeMes(d.previousOpen)}</Button>
        </div>
      )}

      {!d ? <SkeletonCards count={5} /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Kpi icon={<Receipt size={16} />} label="Previsto no mês" value={brl(d.expected)} sub={d.pending > 0 ? `${brl(d.pending)} ainda não entrou` : 'tudo recebido'} />
            <Kpi icon={<TrendingUp size={16} />} label="Recebido" value={brl(s!.receivedClients + s!.otherIncome)} sub={s!.otherIncome ? `${brl(s!.receivedClients)} de clientes + ${brl(s!.otherIncome)} outras` : 'Asaas, Stripe e por fora'} tone="ok" />
            <Kpi icon={<Landmark size={16} />} label="Saídas do mês" value={brl(saidas)} sub={(s!.unpaid ?? 0) > 0 ? `${brl(s!.unpaid!)} ainda a pagar` : 'tudo pago'} tone={(s!.unpaid ?? 0) > 0 ? 'warn' : undefined} />
            <Kpi icon={<Wallet size={16} />} label="Resultado do mês" value={brl(s!.result)} tone={s!.result < 0 ? 'danger' : 'ok'} sub={s!.result < 0 ? 'prejuízo: nada a distribuir' : `${brl(s!.distributable)} a distribuir`} />
            <Kpi icon={<Wallet size={16} />} label="Caixa hoje" value={brl(d.cash.balance)} tone={d.cash.balance < 0 ? 'danger' : undefined}
              sub={d.cash.toPay > 0 ? `${brl(d.cash.toPay)} a pagar${d.cash.overdue > 0 ? ` · ${brl(d.cash.overdue)} vencido` : ''}` : d.cash.since ? `desde ${dataBR(d.cash.since)}` : 'defina o saldo inicial em Cadastros'} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <section className="rounded-2xl bg-panel border border-line p-4 space-y-3">
              <div>
                <h2 className="font-display font-semibold text-ink text-sm">Fechamento de {nomeMes(periodo)}</h2>
                <p className="text-[11px] text-muted">Entradas pelo dia em que o dinheiro caiu ({intervalo(periodo)}); saídas pelo mês a que pertencem (competência), pagas ou não.</p>
              </div>
              <Conta s={s!} />
              {d.closed && d.liveSummary && d.liveSummary.result !== s!.result && (
                <p className="text-xs rounded-lg bg-warn-soft text-warn-ink px-3 py-2">Depois do fechamento entrou/saiu dinheiro com data deste mês: hoje o resultado seria {brl(d.liveSummary.result)}. Reabra e feche de novo para atualizar.</p>
              )}
              {d.closed?.notes && <p className="text-xs text-muted">Obs.: {d.closed.notes}</p>}
            </section>

            <section className="rounded-2xl bg-panel border border-line p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-ink text-sm inline-flex items-center gap-1.5"><Users size={15} /> Parte de cada sócio</h2>
                {travado
                  ? <Button size="sm" variant="ghost" icon={<Unlock size={13} />} loading={w.isPending} onClick={reabrir}>Reabrir</Button>
                  : d.canClose
                    ? <Button size="sm" icon={<Lock size={13} />} loading={w.isPending} onClick={fechar}>Fechar {nomeMes(periodo)}</Button>
                    : <span className="text-[11px] text-muted">Fecha a partir de {fechaEm(periodo)}</span>}
              </div>
              {!d.payouts.length ? <p className="text-sm text-faint">Nenhum sócio cadastrado — cadastre em <b>Cadastros</b>.</p> : (
                <ul className="divide-y divide-line">
                  {d.payouts.map((p) => (
                    <li key={p.partnerId} className="flex items-center gap-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{p.name} <span className="text-xs text-muted font-normal">{p.percent.toLocaleString('pt-BR')}%</span></p>
                        {p.pixKey && <button type="button" className="text-[11px] text-muted hover:text-ink inline-flex items-center gap-1" onClick={() => navigator.clipboard.writeText(p.pixKey!).then(() => toast.ok('Chave Pix copiada'), toast.err)}><Copy size={11} /> Pix: {p.pixKey}</button>}
                      </div>
                      <b className="tnum">{brl(p.amount)}</b>
                      {travado && (p.paidAt
                        ? <button type="button" title="Mudar a data ou desfazer" className="text-[11px] rounded-full px-2 py-0.5 bg-ok-soft text-ok hover:brightness-95" onClick={() => setPagandoSocio(p)}>Pago {dataBR(p.paidAt)}</button>
                        : <Button size="sm" variant="success" icon={<Check size={12} />} disabled={p.amount <= 0} onClick={() => setPagandoSocio(p)}>Paguei</Button>)}
                    </li>
                  ))}
                </ul>
              )}
              {d.partnersPercent !== 100 && d.payouts.length > 0 && <p className="text-xs rounded-lg bg-warn-soft text-warn-ink px-3 py-2">A soma dos sócios é {d.partnersPercent.toLocaleString('pt-BR')}% — precisa dar 100% para fechar.</p>}
              {!travado && <p className="text-[11px] text-faint">Prévia: os valores mudam até fechar. Fechado, eles congelam e você marca quem já recebeu.</p>}
            </section>
          </div>

          <section className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display font-semibold text-ink text-sm mr-auto">Lançamentos de {nomeMes(periodo)}</h2>
              {!travado && (
                <>
                  <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setLancando('entrada')}>Entrada</Button>
                  <Button size="sm" icon={<Plus size={14} />} onClick={() => setLancando('saida')}>Lançar saída</Button>
                </>
              )}
            </div>
            <Lancamentos entries={d.entries} travado={travado} onEditar={setLancando} onPagar={setPagando} />
          </section>

          <section className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display font-semibold text-ink text-sm mr-auto">Mensalidades e cobranças do mês</h2>
              <div className={barra}>
                {([['todos', 'Todos'], ['paid', 'Recebidos'], ['open', 'A vencer'], ['overdue', 'Atrasados']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setFiltro(k)} className={aba(filtro === k)}>{l}</button>
                ))}
              </div>
              <Busca value={busca} onChange={setBusca} />
            </div>
            <TabelaRecebiveis rows={linhas} onReceber={travado ? undefined : setRecebendo} vazio="Nada vencendo neste mês." />
          </section>
        </>
      )}
      {lancando && <LancamentoModal entry={typeof lancando === 'string' ? null : lancando} tipo={lancando === 'entrada' ? 'income' : 'expense'} periodo={periodo} onClose={() => setLancando(null)} />}
      {pagando && <PagarModal entry={pagando} onClose={() => setPagando(null)} />}
      {pagandoSocio && <PagarSocioModal periodo={periodo} payout={pagandoSocio} onClose={() => setPagandoSocio(null)} />}
      {recebendo && <ReceberModal row={recebendo} onClose={() => setRecebendo(null)} />}
    </div>
  );
}
