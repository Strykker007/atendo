'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, MessageSquare, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { SALE_VERDICT_LABEL, type SaleCheckView, type SaleVerdict } from '@atendo/shared';
import { cn } from '@/lib/utils';
import { PageHeader, PageShell, Empty } from '@/components/ui/Page';
import { Button } from '@/components/ui/Button';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { toast } from '@/components/ui/Toast';
import { useUI } from '@/lib/store';
import { FeatureLocked } from '@/components/billing/FeatureLocked';
import { AutoTranscribeNotice } from '@/components/settings/AutoTranscribe';
import { useCan, useHasFeature, useReviewSaleCheck, useSalesSettings, useSaveSalesSettings, useSaleChecks, useSaleSummary, useSalesUsage, type SaleCheckFilter } from '@/lib/hooks';

/**
 * IA de vendas → conferência do "comprou" (docs/ia-vendas.md#conferência-do-comprou). Cada atendimento
 * encerrado como venda é conferido: orçamento pago confirma; sem ele, a IA lê a conversa. Aqui o gestor
 * revisa o que não bateu.
 */
const VERDICT: Record<SaleVerdict, { cls: string; icon: React.ReactNode }> = {
  confirmed: { cls: 'bg-ok-soft text-ok', icon: <ShieldCheck size={12} /> },
  doubtful: { cls: 'bg-warn-soft text-warn-ink', icon: <ShieldAlert size={12} /> },
  no_purchase: { cls: 'bg-danger-soft text-danger-ink', icon: <XCircle size={12} /> },
};
const ABAS: { key: SaleCheckFilter; label: string }[] = [
  { key: 'pending', label: 'Para revisar' },
  { key: 'reviewed', label: 'Revisadas' },
  { key: 'all', label: 'Todas' },
];
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function VendasIaPage() {
  const { has, loading } = useHasFeature('sales_ai');
  const [aba, setAba] = useState<SaleCheckFilter>('pending');
  const resumo = useSaleSummary(30);
  const lista = useSaleChecks(aba);
  if (!loading && !has) return <FeatureLocked title="IA de vendas" text="A IA classifica cada cliente (quente, esfriando, objeção, perfil), dá a próxima ação ao vendedor e confere se o “comprou” do encerramento aconteceu mesmo." />;

  const r = resumo.data;
  const declaradas = r ? r.confirmed + r.doubtful + r.noPurchase : 0;
  return (
    <PageShell>
      <PageHeader title="IA de vendas" subtitle="Conferência das vendas declaradas no encerramento — últimos 30 dias" />
      <LigarIaVendas />
      <AutoTranscribeNotice />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Numero label="Vendas declaradas" valor={declaradas} />
        <Numero label="Confirmadas" valor={r?.confirmed} cls="text-ok" sub={declaradas ? `${Math.round(((r?.confirmed ?? 0) / declaradas) * 100)}%` : undefined} />
        <Numero label="Duvidosas ou sem compra" valor={r ? r.doubtful + r.noPurchase : undefined} cls="text-warn-ink" />
        <Numero label="Para revisar" valor={r?.pending} cls={r?.pending ? 'text-danger-ink' : undefined} />
      </div>

      <ConsumoMes />

      <div className="flex gap-1 border-b border-line">
        {ABAS.map((a) => (
          <button key={a.key} type="button" onClick={() => setAba(a.key)}
            className={cn('px-3 py-2 text-sm -mb-px border-b-2', aba === a.key ? 'border-accent text-ink font-medium' : 'border-transparent text-muted hover:text-ink')}>
            {a.label}
          </button>
        ))}
      </div>

      {lista.isLoading ? <SkeletonRows /> : !lista.data?.length ? (
        <Empty icon={<ShieldCheck size={22} />} title={aba === 'pending' ? 'Nada para revisar' : 'Nenhuma conferência'} text={aba === 'pending' ? 'Toda venda declarada bateu com a conversa ou com um orçamento pago.' : 'As conferências aparecem aqui conforme os atendimentos são encerrados como venda.'} />
      ) : (
        <ul className="space-y-2">{lista.data.map((c) => <Conferencia key={c.id} c={c} />)}</ul>
      )}
    </PageShell>
  );
}

function Numero({ label, valor, cls, sub }: { label: string; valor: number | undefined; cls?: string; sub?: string }) {
  return (
    <div className="rounded-2xl bg-panel border border-line p-3">
      <div className="text-[12px] text-muted">{label}</div>
      <div className={cn('font-display text-xl font-semibold tnum', cls ?? 'text-ink')}>{valor ?? '—'}{sub && <span className="ml-1.5 text-[12px] font-normal text-muted">{sub}</span>}</div>
    </div>
  );
}

function Conferencia({ c }: { c: SaleCheckView }) {
  const router = useRouter();
  const setConversation = useUI((s) => s.setConversation);
  const revisar = useReviewSaleCheck();
  const [nota, setNota] = useState('');
  const v = VERDICT[c.verdict];
  const decidir = (decision: 'confirmed' | 'rejected') =>
    revisar.mutateAsync({ id: c.id, decision, note: nota }).then(() => toast.ok(decision === 'confirmed' ? 'Venda confirmada' : 'Marcado: não houve venda'), toast.err);
  return (
    <li className="rounded-2xl bg-panel border border-line p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn('inline-flex items-center gap-1 text-[11px] font-semibold rounded-md px-1.5 py-0.5', v.cls)}>{v.icon}{SALE_VERDICT_LABEL[c.verdict]}</span>
        <button type="button" className="font-medium text-ink hover:underline inline-flex items-center gap-1" onClick={() => { setConversation(c.conversationId); router.push('/conversas'); }} title="Abrir conversa">
          <MessageSquare size={13} />{c.contactName ?? 'Contato'}
        </button>
        <span className="text-muted">· {c.sellerName ?? 'sem vendedor'} · {new Date(c.closedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}{c.value ? ` · ${brl(c.value)}` : ''}</span>
        {c.source === 'budget' && <span className="text-[11px] text-muted">(orçamento pago)</span>}
      </div>
      <p className="text-[13px] text-ink">{c.reason}</p>
      {c.evidence && <blockquote className="text-[12.5px] text-muted border-l-2 border-line pl-2 italic">“{c.evidence}”</blockquote>}
      {c.reviewedAt ? (
        <p className="text-[12px] text-muted">
          {c.reviewDecision === 'confirmed' ? <CheckCircle2 size={12} className="inline mr-1 text-ok" /> : <XCircle size={12} className="inline mr-1 text-danger-ink" />}
          {c.reviewDecision === 'confirmed' ? 'Houve venda' : 'Não houve venda'}, revisado por {c.reviewedByName ?? '—'} em {new Date(c.reviewedAt).toLocaleDateString('pt-BR')}{c.reviewNote ? ` — ${c.reviewNote}` : ''}
        </p>
      ) : c.verdict !== 'confirmed' && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} placeholder="Observação (opcional)" className="flex-1 min-w-[180px] rounded-lg border border-line bg-field px-2.5 py-1.5 text-[13px]" />
          <Button size="sm" variant="ghost" loading={revisar.isPending} onClick={() => decidir('confirmed')}>Houve venda</Button>
          <Button size="sm" loading={revisar.isPending} onClick={() => decidir('rejected')}>Não houve venda</Button>
        </div>
      )}
    </li>
  );
}

const mil = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : String(n));

/** Consumo de IA do mês (docs/ia-vendas.md#consumo): quanto a IA de vendas gastou e quanto falta do teto. */
function ConsumoMes() {
  const { data: u } = useSalesUsage();
  if (!u?.sales) return null;
  const linhas = [
    { label: 'Análises automáticas', d: u.sales.signal, dica: 'Uma a cada rajada de mensagens. Não gastam interações do plano.' },
    { label: 'Conferências do "comprou"', d: u.sales.check, dica: 'Uma por encerramento como venda sem orçamento pago.' },
    { label: 'Perguntas à IA', d: u.sales.help, dica: 'Pedidas pelo vendedor. Cada uma gasta 1 interação do plano.' },
  ];
  const custoVendas = linhas.reduce((t, l) => t + l.d.costBrl, 0);
  const cap = u.costCapBrl ?? 0;
  const pct = cap ? Math.min(100, Math.round(((u.costBrl ?? 0) / cap) * 100)) : null;
  const { used, included } = u.interactions;
  const a = u.analyses;
  const restantes = Math.max(0, a.included - a.used);
  return (
    <div className="rounded-xl border border-line bg-panel p-3 space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-semibold text-ink">Consumo da IA neste mês</span>
        <span className="text-[12px] text-muted">IA de vendas: {brl(custoVendas)} de {brl(u.costBrl ?? 0)} gastos com IA no total</span>
      </div>
      {a.paused && (
        <p className="rounded-md bg-warn-soft text-warn-ink px-2.5 py-1.5 text-[12px]">
          As análises automáticas do mês acabaram e não há saldo de IA: a faixa das conversas parou de atualizar. Compre saldo em{' '}
          <a href="/plano" className="font-medium underline">Plano e uso</a> para continuar (o “Perguntar à IA” segue pelas interações do plano).
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-[11px] text-muted"><th className="font-normal py-1">Uso</th><th className="font-normal text-right">Vezes</th><th className="font-normal text-right">Tokens</th><th className="font-normal text-right">Custo</th></tr></thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.label} className="border-t border-line/60" title={l.dica}>
                <td className="py-1 text-ink">{l.label}</td>
                <td className="text-right tnum">{l.d.count}</td>
                <td className="text-right tnum">{mil(l.d.tokens)}</td>
                <td className="text-right tnum">{brl(l.d.costBrl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid sm:grid-cols-2 gap-3 text-[12px]">
        <Medidor
          label="Análises automáticas do plano"
          valor={a.included ? `${a.used} de ${a.included}${restantes ? ` · faltam ${restantes}` : ''}` : `${a.used} · nenhuma incluída`}
          pct={a.included ? Math.min(100, Math.round((a.used / a.included) * 100)) : null}
        />
        <div className="space-y-1">
          <div className="flex justify-between gap-2"><span className="text-muted">Custo médio por análise</span><span className="tnum text-ink">{u.avgAnalysisCostBrl != null ? brl(u.avgAnalysisCostBrl) : '—'}</span></div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">Saldo de IA</span>
            <span className="tnum text-ink">{brl(u.creditBalanceBrl ?? 0)}{u.analysesWithCredit != null ? ` · ≈ ${u.analysesWithCredit} análises` : ''}</span>
          </div>
        </div>
        <Medidor label="Teto de gasto com IA do mês" valor={cap ? `${brl(u.costBrl ?? 0)} de ${brl(cap)}` : `${brl(u.costBrl ?? 0)} · sem teto`} pct={pct} />
        <Medidor label="Interações do plano" valor={included ? `${used} de ${included}${used < included ? ` · faltam ${included - used}` : ''}` : `${used} · nenhuma incluída`} pct={included ? Math.min(100, Math.round((used / included) * 100)) : null} />
      </div>
    </div>
  );
}

function Medidor({ label, valor, pct }: { label: string; valor: string; pct: number | null }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-2"><span className="text-muted">{label}</span><span className="tnum text-ink">{valor}</span></div>
      {pct !== null && <div className="h-1.5 rounded bg-field overflow-hidden"><div className={cn('h-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warn' : 'bg-ok')} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

/**
 * Ligar/desligar a IA de vendas na empresa (docs/ia-vendas.md#ligar-e-desligar). Empresa que só faz
 * atendimento não precisa da análise: desligada, a faixa e os selos somem e nada é gasto.
 */
function LigarIaVendas() {
  const cfg = useSalesSettings();
  const save = useSaveSalesSettings();
  const pode = useCan('billing.manage');
  if (!cfg.data) return null;
  const on = cfg.data.on;
  async function alternar() {
    try {
      await save.mutateAsync(!on);
      toast.ok(on ? 'IA de vendas desligada nesta empresa' : 'IA de vendas ligada: a análise começa nas próximas mensagens');
    } catch (err) { toast.err(err); }
  }
  return (
    <label className={cn('flex items-start gap-3 rounded-xl border px-4 py-3', on ? 'border-line' : 'border-warn/40 bg-warn-soft', pode ? 'cursor-pointer' : 'cursor-default')}>
      <input type="checkbox" className="mt-0.5" checked={on} disabled={!pode || save.isPending} onChange={alternar} />
      <span className="text-sm">
        <span className="font-medium text-ink">{on ? 'Análise da IA de vendas ligada' : 'Análise da IA de vendas desligada'}</span>
        <span className="block text-xs text-muted mt-0.5">
          A IA lê as conversas para classificar o cliente (quente, perfil, objeção) e conferir o &quot;comprou&quot;. Se a empresa só faz atendimento, desligue: a faixa no chat some e nada é gasto.
          Para um contato só (suporte, cobrança), use <b>Não é venda</b> na faixa da conversa.{!pode && ' Só quem cuida da cobrança muda esta opção.'}
        </span>
      </span>
    </label>
  );
}
