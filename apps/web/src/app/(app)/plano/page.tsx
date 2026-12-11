'use client';
import { CreditCard, MessageSquare, FileText, Smartphone, Users, AlertTriangle, Sparkles, Workflow, Zap, Store } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PageHeader, PageShell } from '@/components/ui/Page';
import { Skeleton, SkeletonCards } from '@/components/ui/Skeleton';
import { useUsage, usePlans, useInvoices, useCheckout, usePortal, useMe, useAiUsage, useHasFeature, useCan, useAsaasPending, useCompanies, type Plan, type AsaasPayment } from '@/lib/hooks';
import { AsaasCheckoutModal } from '@/components/billing/AsaasCheckoutModal';
import { MetaCostsSection } from '@/components/billing/MetaCostsSection';
import { AiCreditsSection } from '@/components/billing/AiCreditsSection';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { toast } from '@/components/ui/Toast';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, Suspense } from 'react';
import { ExternalLink, Check, Receipt, CalendarClock } from 'lucide-react';
import Link from 'next/link';
import { SectionTabs } from '@/components/layout/SectionTabs';
import { AI_TASK_LABEL } from '@atendo/shared';

const STATUS: Record<string, { label: string; cls: string }> = {
  trialing: { label: 'Período de teste', cls: 'bg-meta-soft text-meta-ink' },
  active: { label: 'Ativa', cls: 'bg-accent-soft text-accent' },
  past_due: { label: 'Pagamento pendente', cls: 'bg-warn-soft text-warn-ink' },
  suspended: { label: 'Suspensa', cls: 'bg-danger-soft text-danger-ink' },
  canceled: { label: 'Cancelada', cls: 'bg-field text-muted' },
};
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Limite de quantidade para leitura: `null`/ausente = ilimitado. */
/** Incluído no mês para leitura: `null` = ilimitado. */
const qtdMes = (n: number | null, oque: string, ilimitado: string) => (n === null ? `${oque} ${ilimitado}/mês` : `${n.toLocaleString('pt-BR')} ${oque}/mês`);
const qtd = (n: number | null | undefined, um: string, varios: string) => (n == null ? `${varios} ilimitados` : `${n} ${n === 1 ? um : varios}`);

/** 'AAAA-MM-DD' → dd/mm/aaaa sem passar por Date (evita voltar um dia pelo fuso) */
const dataYmd = (ymd: string) => ymd.split('-').reverse().join('/');

export default function PlanoPage() {
  return <Suspense><PlanoInner /></Suspense>;
}

function PlanoInner() {
  const { data: u, refetch, error } = useUsage();
  const me = useMe();
  // esconder na tela é conveniência; quem autoriza é a API
  const isAdmin = useCan('billing.manage');
  const plans = usePlans();
  const invoices = useInvoices();
  const checkout = useCheckout();
  const portal = usePortal();
  const params = useSearchParams();
  // Asaas: checkout em modal (PIX/cartão) em vez de redirecionar
  const [asaasPlan, setAsaasPlan] = useState<Plan | null>(null);
  const [asaasPay, setAsaasPay] = useState<AsaasPayment | null>(null);
  // conta nova com a ativação em aberto: o Pix dela é a "cobrança em aberto" do Asaas (docs/05#cobrança-de-ativação)
  // sem gateway com Pix avulso de Vencimentos em aberto: o "Pagar com Pix" abre o QR dele
  const asaasSub = u?.subscriptionGateway === 'asaas' || u?.billingNotice?.kind === 'activation_due' || (u?.billingNotice?.kind === 'payment_due' && u.billingNotice.hasCharge === true);
  const pending = useAsaasPending(isAdmin && asaasSub);
  const openPayment = pending.data?.payment ?? null;
  const closeAsaas = useCallback(() => { setAsaasPlan(null); setAsaasPay(null); }, []);
  // com empresas, trocar de plano pede confirmação dizendo para quais empresas vale
  const [confirmar, setConfirmar] = useState<Plan | null>(null);
  const companies = useCompanies();
  // "Pagar com Pix" do aviso do topo / do e-mail: abre direto o QR da mensalidade em aberto
  const [pagarAberto, setPagarAberto] = useState(false);
  useEffect(() => {
    if (params.get('pagar') && openPayment && !pagarAberto) { setPagarAberto(true); setAsaasPay(openPayment); }
  }, [params, openPayment, pagarAberto]);
  useEffect(() => {
    if (params.get('success')) { toast.ok('Assinatura confirmada! Obrigado.'); refetch(); }
    if (params.get('changed')) { toast.ok('Plano alterado. A diferença é ajustada na próxima fatura.'); refetch(); }
    if (params.get('canceled')) toast.err('Checkout cancelado.');
  }, [params, refetch]);

  const go = (p: Promise<{ url: string }>) => p.then((r) => { window.location.href = r.url; }).catch(toast.err);
  // sem isto um erro da API deixava o skeleton girando para sempre
  if (!u && error) return (
    <PageShell width="max-w-4xl">
      <PageHeader title="Plano e uso" />
      <div className="flex gap-2 rounded-xl bg-danger-soft border border-danger/30 p-4 text-sm text-danger-ink">
        <AlertTriangle size={18} className="shrink-0" />
        <span className="flex-1">Não foi possível carregar o plano: {error instanceof Error ? error.message : String(error)}</span>
        <button className="underline font-medium" onClick={() => refetch()}>Tentar de novo</button>
      </div>
    </PageShell>
  );
  if (!u) return (
    <PageShell width="max-w-4xl">
      <PageHeader title="Plano e uso" subtitle="Carregando consumo…" />
      <div className="rounded-2xl bg-panel border border-line p-5 flex gap-6"><Skeleton className="w-12 h-12 rounded-xl" /><Skeleton className="h-10 flex-1" /></div>
      <SkeletonCards count={4} />
    </PageShell>
  );
  if (me.data?.role === 'super_admin') return <PageShell><PageHeader title="Plano e uso" subtitle="Você é o dono do sistema — não tem plano. O financeiro de todos os clientes fica em Financeiro (dono)." /></PageShell>;
  if (!u.limits) return <PageShell><PageHeader title="Plano e uso" /><p className="text-sm text-muted">Este cliente não tem assinatura. Fale com o suporte.</p></PageShell>;

  const L = u.limits;
  const st = STATUS[u.status ?? ''] ?? STATUS.active;
  const fimGratis = u.freePlan?.durationDays && u.currentPeriodEnd ? new Date(u.currentPeriodEnd).toLocaleDateString('pt-BR') : null;
  const [y, m] = u.period.split('-');
  const periodLabel = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  // Com empresas, o plano desta tela é o do GRUPO: vale para as que herdam. As de plano próprio
  // (só o dono configura) não mudam aqui — e a tela precisa dizer isso, senão o cliente não sabe
  // de qual empresa está trocando o plano. Ver docs/empresas.md#cobrança.
  const empresas = (companies.data ?? []).filter((c) => c.isActive);
  const temEmpresas = empresas.length > 0;
  const doGrupo = empresas.filter((c) => c.billingType === 'CONSOLIDATED_GROUP');
  const proprias = empresas.filter((c) => c.billingType === 'INDIVIDUAL');
  const nomes = (l: { name: string }[]) => l.map((c) => c.name).join(', ');
  const escopo = temEmpresas
    ? `Vale para ${doGrupo.length ? nomes(doGrupo) : 'a conta (nenhuma empresa herda o plano do grupo)'}.${proprias.length ? ` Não muda: ${nomes(proprias)} (plano próprio).` : ''}`
    : undefined;
  const escolher = (p: Plan) => (u.gateway === 'asaas' ? setAsaasPlan(p) : go(checkout.mutateAsync(p.id)));

  return (
    <PageShell width="max-w-4xl">
      <PageHeader title="Plano e uso" subtitle={`Consumo de ${periodLabel}. Os contadores zeram no início de cada mês.`} />
      <SectionTabs section="configuracoes" label="Configurações e plano" />

      {/* Cartão do plano */}
      <div className="rounded-2xl bg-panel border border-line p-4 flex flex-wrap items-center gap-5">
        <div className="w-12 h-12 rounded-xl bg-accent-soft text-accent grid place-items-center"><CreditCard size={22} /></div>
        <div className="flex-1 min-w-40">
          <div className="text-xs text-muted">{temEmpresas ? 'Plano do grupo' : 'Plano atual'}</div>
          <div className="text-lg font-semibold">{u.plan}</div>
          {temEmpresas && <div className="text-xs text-muted">{doGrupo.length ? <>Vale para <b className="text-ink font-medium">{nomes(doGrupo)}</b></> : 'Nenhuma empresa usa o plano do grupo'}</div>}
        </div>
        <div>
          <div className="text-xs text-muted">Mensalidade</div>
          <div className="font-medium">{u.freePlan ? 'Gratuito' : u.priceMonth != null ? brl(u.priceMonth) : '—'}{u.billingCycle === 'yearly' && <span className="text-[11px] text-muted font-normal"> (plano anual)</span>}{u.units > 1 && <span className="text-[11px] text-muted font-normal"> · {u.units} empresas</span>}</div>
          {/* reajuste já avisado: aparece aqui também, não só no e-mail, porque e-mail se perde
              e a conta do mês que vem não pode ser surpresa */}
          {u.customPlan && (
            <div className="text-[11px] text-accent-ink mt-0.5">
              Condições personalizadas{u.customPlan.expiresAt ? ` até ${new Date(u.customPlan.expiresAt).toLocaleDateString('pt-BR')}` : ''}
            </div>
          )}
          {u.priceChange && (
            <div className="text-[11px] text-warn-ink mt-0.5" title={`A partir de ${new Date(u.priceChange.at).toLocaleDateString('pt-BR')}`}>
              {brl(u.priceChange.priceMonth)} a partir de {new Date(u.priceChange.at).toLocaleDateString('pt-BR')}
            </div>
          )}
        </div>
        {/* gratuito não tem excedente (a quota trava) nem renovação paga: mostrar isso seria ruído */}
        {!u.freePlan && (
          <div>
            <div className="text-xs text-muted">Excedente até agora</div>
            <div className={cn('font-medium', u.overageAmount > 0 && 'text-warn-ink')}>{brl(u.overageAmount)}</div>
          </div>
        )}
        <div>
          <div className="text-xs text-muted">{u.freePlan ? 'Gratuidade' : asaasSub ? 'Próximo vencimento' : 'Renova em'}</div>
          <div className="font-medium">{u.freePlan ? (fimGratis ? `até ${fimGratis}` : 'Permanente') : u.currentPeriodEnd ? new Date(u.currentPeriodEnd).toLocaleDateString('pt-BR') : '—'}</div>
        </div>
        {u.cancelDeadline && (
          // o Asaas gera cada parcela 40 dias antes: cancelando até esta data, a próxima não nasce
          <div title={`Cancelando até esta data, a parcela de ${dataYmd(u.cancelDeadline.nextCharge)} não é gerada.`}>
            <div className="text-xs text-muted">Cancelar sem a próxima parcela até</div>
            <div className="font-medium">{dataYmd(u.cancelDeadline.cancelBy)}</div>
          </div>
        )}
        <span className={cn('text-xs rounded-full px-2.5 py-1', st.cls)}>{st.label}</span>
        {/* portal só existe no Stripe; no Asaas o caminho é pagar a cobrança em aberto aqui */}
        {isAdmin && !u.freePlan && (u.subscriptionGateway ?? u.gateway) === 'stripe' && (
          <Button size="sm" variant="ghost" icon={<ExternalLink size={13} />} loading={portal.isPending} onClick={() => go(portal.mutateAsync())}>Pagamento e faturas</Button>
        )}
        {isAdmin && asaasSub && openPayment && (
          <Button size="sm" variant={openPayment.status === 'OVERDUE' ? 'primary' : 'ghost'} onClick={() => setAsaasPay(openPayment)}>
            Pagar {brl(openPayment.value)}{openPayment.status === 'OVERDUE' ? ' (vencida)' : ` · vence ${new Date(`${openPayment.dueDate}T12:00:00`).toLocaleDateString('pt-BR')}`}
          </Button>
        )}
      </div>
      {proprias.length > 0 && (
        <div className="rounded-2xl bg-panel border border-line">
          <div className="px-4 py-2.5 border-b border-line text-sm font-medium text-ink flex items-center gap-2"><Store size={15} className="text-muted" /> Empresas com plano próprio</div>
          <ul className="divide-y divide-line">
            {proprias.map((c) => (
              <li key={c.id} className="px-4 py-2 flex flex-wrap items-baseline gap-x-3 text-sm">
                <span className="font-medium text-ink">{c.name}</span>
                <span className="text-muted">{c.subscription ? c.subscription.plan.name : 'plano a definir'}</span>
                {c.subscription && <span className="ml-auto text-xs text-faint">vence {new Date(c.subscription.currentPeriodEnd).toLocaleDateString('pt-BR')}</span>}
              </li>
            ))}
          </ul>
          <p className="px-4 py-2 border-t border-line text-xs text-muted">Pagas em Vencimentos. Para trocar o plano de uma delas, fale com o suporte.</p>
        </div>
      )}
      {isAdmin && (
        <Link href="/plano/vencimentos" className="flex items-center gap-3 rounded-2xl bg-panel border border-line px-4 py-3 text-sm hover:border-accent">
          <CalendarClock size={18} className="text-accent shrink-0" />
          <span className="flex-1"><b className="text-ink">Vencimentos</b> <span className="text-muted">— assinatura do grupo e de cada empresa numa lista só; pague tudo num boleto/PIX único.</span></span>
          <span className="text-accent-ink text-xs font-medium">Abrir</span>
        </Link>
      )}
      {u.cancelAtPeriodEnd && <p className="rounded-lg bg-warn-soft border border-warn/30 px-4 py-2 text-sm text-warn-ink">Cancelamento agendado: a assinatura termina em {u.currentPeriodEnd ? new Date(u.currentPeriodEnd).toLocaleDateString('pt-BR') : '—'}. Você pode reativar em “Pagamento e faturas”.</p>}

      {(u.status === 'past_due' || u.status === 'suspended') && (
        <div className="flex gap-2 rounded-xl bg-danger-soft border border-danger/30 p-4 text-sm text-danger-ink">
          <AlertTriangle size={18} className="shrink-0" />
          <span>{u.status === 'suspended' && u.freePlan ? 'O período gratuito terminou: os números continuam recebendo mensagens, mas para responder é preciso assinar um plano abaixo.' : u.status === 'suspended' ? 'Assinatura suspensa: os números continuam recebendo mensagens, mas não é possível responder até regularizar o pagamento.' : 'Há um pagamento pendente. Regularize para evitar a suspensão.'}</span>
        </div>
      )}

      {/* Medidores */}
      <div className="grid gap-4 md:grid-cols-2">
        {(L.billingUnit ?? 'messages') === 'conversations' ? (
          <Meter icon={<MessageSquare size={18} />} label="Conversas" used={u.used.conversations ?? 0} max={L.includedConversationsMonth === undefined ? 0 : L.includedConversationsMonth} hard={L.hardLimit} overage={L.overagePricePerConversation} hint="Uma conversa = uma janela de 24h com o mesmo contato. Seu plano é cobrado por conversa; as mensagens dentro dela não contam." />
        ) : (
          <Meter icon={<MessageSquare size={18} />} label="Mensagens enviadas" used={u.used.messages} max={L.includedMessagesMonth} hard={L.hardLimit} overage={L.overagePricePerMessage} hint={`${u.used.messagesIn.toLocaleString('pt-BR')} recebidas (não contam no limite) · ${(u.used.conversations ?? 0).toLocaleString('pt-BR')} conversas no mês`} />
        )}
        <Meter icon={<FileText size={18} />} label="Templates (Meta)" used={u.used.templates} max={L.includedTemplatesMonth} hard={L.hardLimit} overage={L.overagePricePerTemplate} hint="Só mensagens ativas pela API oficial custam template" />
        <Meter icon={<Smartphone size={18} />} label="Números" used={u.used.numbers} max={L.maxNumbers} hard />
        <Meter icon={<Users size={18} />} label="Atendentes" used={u.used.agents} max={L.maxAgents} hard />
        {L.maxFlows != null && <Meter icon={<Workflow size={18} />} label="Fluxos ativos" used={u.used.flows} max={L.maxFlows} hard hint="Rascunhos desativados não contam." />}
        {L.maxQuickReplies != null && <Meter icon={<Zap size={18} />} label="Respostas rápidas" used={u.used.quickReplies} max={L.maxQuickReplies} hard />}
        {L.maxCompanies != null && <Meter icon={<Store size={18} />} label="Empresas / unidades" used={u.used.companies ?? 0} max={L.maxCompanies} hard />}
        <AiMeter limits={L} />
      </div>

      {/* consumo de IA do mês por tipo: medir quanto cada uso custa (docs/15-ia.md#consumo-por-tipo) */}
      <AiByKind />

      {/* saldo de IA pré-pago (docs/15-ia.md#saldo-de-ia) */}
      {isAdmin && <AiCreditsSection />}

      <div className="rounded-2xl bg-panel border border-line p-5 text-sm text-muted space-y-1">
        <p className="font-medium text-ink">Como funciona o limite</p>
        {L.hardLimit ? (
          <p>Seu plano é <b>fixo</b>: ao atingir o limite de mensagens ou templates, o envio é bloqueado até o próximo mês ou até fazer upgrade. Você recebe aviso em 80% e 100%.</p>
        ) : (
          <p>Seu plano permite <b>excedente</b>: acima do incluído, cada mensagem custa {L.overagePricePerMessage != null ? brl(L.overagePricePerMessage) : '—'} e cada template {L.overagePricePerTemplate != null ? brl(L.overagePricePerTemplate) : '—'}, cobrados na próxima fatura. Você recebe aviso em 80% e 100%.</p>
        )}
      </div>

      {/* gasto com a Meta: só aparece com número oficial (docs/gasto-meta.md) */}
      {isAdmin && <MetaCostsSection />}

      {/* Planos */}
      {isAdmin && (
        <section className="space-y-3">
          <h2 className="font-display font-semibold text-ink">{temEmpresas ? 'Mudar o plano do grupo' : 'Planos'}</h2>
          {escopo && <p className="text-sm text-muted -mt-2">{escopo}</p>}
          {!u.billingEnabled && <p className="text-sm text-muted">Cobrança online ainda não configurada — para mudar de plano, fale com o suporte.</p>}
          <div className="grid gap-4 md:grid-cols-3">
            {plans.data?.map((p) => {
              const current = p.id === u.planId;
              const L = p.limits;
              // botão desabilitado precisa dizer por quê: sem isto o cliente vê um botão
              // morto e não sabe se é ele, se é o sistema, ou se quebrou
              // no Asaas o valor vai na assinatura: plano não precisa de price para ser vendido
              const semPreco = u.gateway === 'stripe' && !p.stripePriceId;
              return (
                <div key={p.id} className={cn('rounded-2xl border p-5 space-y-3 bg-panel', current ? 'border-accent ring-1 ring-accent' : 'border-line')}>
                  <div className="flex items-baseline justify-between">
                    <div className="font-display font-semibold text-ink">{p.name}</div>
                    {current && <span className="text-[10px] font-bold uppercase tracking-wider text-accent-ink bg-accent-soft rounded px-1.5 py-0.5">Atual</span>}
                  </div>
                  {p.billingCycle === 'yearly' && p.priceYear != null ? (
                    <div className="text-2xl font-semibold text-ink tnum">{brl(Number(p.priceYear))}<span className="text-sm text-muted font-normal">/ano</span><div className="text-xs text-muted font-normal">equivale a {brl(Number(p.priceMonth))}/mês</div></div>
                  ) : (
                    <div className="text-2xl font-semibold text-ink tnum">{brl(Number(p.priceMonth))}<span className="text-sm text-muted font-normal">/mês</span></div>
                  )}
                  {/* promoção de entrada que ele ganha ao assinar (a API já aplicou as regras: plano, janela, não acumula) */}
                  {p.promotion && (
                    <div className="rounded-lg bg-ok-soft text-ok px-2.5 py-1.5 text-[12px]">
                      <b>{p.promotion.name}: {p.promotion.discountPercent.toLocaleString('pt-BR')}% off</b> — {brl(p.promotion.priceMonth)}/mês por {p.promotion.durationMonths} {p.promotion.durationMonths === 1 ? 'mês' : 'meses'}. Assine até {new Date(p.promotion.endsAt).toLocaleDateString('pt-BR')}.
                    </div>
                  )}
                  <ul className="text-sm text-muted space-y-1">
                    <li className="flex gap-2"><Check size={14} className="text-ok mt-0.5 shrink-0" />{qtd(L.maxNumbers, 'número', 'números')} · {qtd(L.maxAgents, 'atendente', 'atendentes')}</li>
                    <li className="flex gap-2"><Check size={14} className="text-ok mt-0.5 shrink-0" />{L.billingUnit === 'conversations' ? qtdMes(L.includedConversationsMonth === undefined ? 0 : L.includedConversationsMonth, 'conversas', 'ilimitadas') : qtdMes(L.includedMessagesMonth, 'mensagens', 'ilimitadas')}</li>
                    <li className="flex gap-2"><Check size={14} className="text-ok mt-0.5 shrink-0" />{qtdMes(L.includedTemplatesMonth, 'templates', 'ilimitados')}</li>
                    <li className="flex gap-2"><Check size={14} className="text-ok mt-0.5 shrink-0" />{L.hardLimit ? 'Bloqueia ao atingir o limite' : `Excedente ${brl(L.overagePricePerMessage ?? 0)}/msg`}</li>
                  </ul>
                  <Button className="w-full" variant={current ? 'ghost' : 'primary'} disabled={current || !u.billingEnabled || semPreco} loading={checkout.isPending && checkout.variables === p.id} onClick={() => (temEmpresas ? setConfirmar(p) : escolher(p))}>
                    {current ? 'Plano atual' : u.status && u.status !== 'canceled' && u.billingEnabled ? 'Mudar para este' : 'Assinar'}
                  </Button>
                  {semPreco && <p className="text-xs text-muted text-center">Este plano ainda não está à venda online — fale com o suporte para mudar.</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <AsaasCheckoutModal plan={asaasPlan} payment={asaasPay} escopo={escopo} onClose={closeAsaas} />
      <ConfirmDialog
        open={!!confirmar}
        title={`Mudar o plano do grupo para ${confirmar?.name ?? ''}?`}
        text={escopo ?? ''}
        confirmLabel="Continuar"
        onConfirm={() => { if (confirmar) escolher(confirmar); }}
        onClose={() => setConfirmar(null)}
      />

      {/* Faturas */}
      {isAdmin && !!invoices.data?.length && (
        <section className="rounded-2xl bg-panel border border-line overflow-hidden">
          <div className="px-5 py-3 border-b border-line font-display font-semibold text-ink flex items-center gap-2"><Receipt size={16} className="text-muted" /> Faturas</div>
          <table className="w-full text-sm">
            <thead className="bg-field text-left text-xs text-muted uppercase tracking-wide"><tr><th className="px-5 py-2">Período</th><th className="px-5 py-2 text-right">Base</th><th className="px-5 py-2 text-right">Excedente</th><th className="px-5 py-2 text-right">Total</th><th className="px-5 py-2">Status</th><th></th></tr></thead>
            <tbody className="divide-y divide-line">
              {invoices.data.map((i) => (
                <tr key={i.id}>
                  <td className="px-5 py-2.5 tnum">{i.period}</td>
                  <td className="px-5 py-2.5 text-right tnum">{brl(Number(i.baseAmount))}</td>
                  <td className="px-5 py-2.5 text-right tnum">{brl(Number(i.overageAmount))}</td>
                  <td className="px-5 py-2.5 text-right tnum font-semibold">{brl(Number(i.totalAmount))}</td>
                  <td className="px-5 py-2.5"><span className={cn('text-xs rounded-full px-2 py-0.5', i.status === 'paid' ? 'bg-ok-soft text-ok' : i.status === 'failed' ? 'bg-danger-soft text-danger-ink' : 'bg-field text-muted')}>{{ draft: 'Rascunho', open: 'Em aberto', paid: 'Paga', failed: 'Falhou', void: 'Cancelada' }[i.status]}</span></td>
                  <td className="px-5 py-2.5 text-right">{i.hostedUrl && <a href={i.hostedUrl} target="_blank" rel="noreferrer" className="text-accent-ink text-xs underline">ver</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </PageShell>
  );
}

/** Consumo de IA. Só aparece quando o plano tem alguma funcionalidade de IA. */
function AiMeter({ limits }: { limits: { includedAiInteractionsMonth?: number; aiMonthlyCostCap?: number; features?: string[] } }) {
  const copilot = useHasFeature('ai_copilot');
  const flows = useHasFeature('ai_flows');
  const transcribe = useHasFeature('ai_transcribe');
  const ai = useAiUsage();
  if (!copilot.has && !flows.has && !transcribe.has) return null;
  const included = limits.includedAiInteractionsMonth ?? 0;
  const cap = limits.aiMonthlyCostCap ?? 0;
  const custo = ai.data?.costBrl ?? 0;
  return (
    <Meter
      icon={<Sparkles size={18} />}
      label="Interações de IA"
      used={ai.data?.interactions ?? 0}
      max={included}
      hard
      hint={`Sugestão, reescrita, resumo, transcrição de áudio e resposta da IA nos fluxos; passou, usa o saldo de IA${cap ? ` · teto de gasto ${brl(cap)}/mês (${brl(custo)} usados)` : ''}${ai.data?.ownKeyInteractions ? ` · ${ai.data.ownKeyInteractions} pela sua chave própria (fora do limite)` : ''}`}
    />
  );
}

/** rótulos dos tipos fora de AI_TASK_LABEL (IA de vendas) */
const KIND_EXTRA: Record<string, string> = { sales_signal: 'IA de vendas: análise automática', sale_check: 'IA de vendas: conferência do "comprou"', sales_help: 'IA de vendas: Perguntar à IA' };

/**
 * Consumo de IA do mês por tipo (Argumentar, agente, leitura de foto...). Quantidade para o cliente;
 * o custo em R$ só para o dono da plataforma entrando na conta (é custo do fornecedor, não preço).
 */
function AiByKind() {
  const ai = useAiUsage();
  const me = useMe();
  const rows = (ai.data?.byKind ?? []).filter((k) => k.count > 0).sort((a, b) => b.count - a.count);
  if (!rows.length) return null;
  const custo = !!me.data?.impersonatorId;
  return (
    <div className="rounded-2xl bg-panel border border-line p-4 space-y-2">
      <p className="text-sm font-medium text-ink flex items-center gap-2"><Sparkles size={16} className="text-faint" /> IA no mês, por tipo de uso</p>
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-muted text-left"><th className="font-normal py-1">Uso</th><th className="font-normal py-1 text-right">Vezes</th>{custo && <th className="font-normal py-1 text-right" title="Custo do fornecedor de IA (só você vê, entrando como administrador da plataforma)">Custo</th>}</tr></thead>
        <tbody>
          {rows.map((k) => (
            <tr key={k.kind} className="border-t border-line/60">
              <td className="py-1.5 text-ink">{(AI_TASK_LABEL as Record<string, string>)[k.kind] ?? KIND_EXTRA[k.kind] ?? k.kind}</td>
              <td className="py-1.5 text-right tnum">{k.count.toLocaleString('pt-BR')}</td>
              {custo && <td className="py-1.5 text-right tnum">{brl(k.costBrl)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `max` null = ilimitado: mostra só o uso, sem barra de risco. */
function Meter({ icon, label, used, max, hard, overage, hint }: { icon: React.ReactNode; label: string; used: number; max: number | null; hard: boolean; overage?: number | null; hint?: string }) {
  const ratio = max ? used / max : 0;
  const pct = Math.min(100, Math.round(ratio * 100));
  const tone = ratio >= 1 ? 'bg-danger' : ratio >= 0.8 ? 'bg-warn' : 'bg-accent';
  return (
    <div className="rounded-2xl bg-panel border border-line p-4 space-y-2.5">
      <div className="flex items-center gap-2 text-sm font-medium"><span className="text-faint">{icon}</span>{label}</div>
      <div className="flex items-baseline gap-1">
        <span className="text-2xl font-semibold">{used.toLocaleString('pt-BR')}</span>
        <span className="text-sm text-faint">/ {max === null ? 'ilimitado' : max.toLocaleString('pt-BR')}</span>
        <span className={cn('ml-auto text-xs font-medium', ratio >= 1 ? 'text-danger' : ratio >= 0.8 ? 'text-warn' : 'text-faint')}>{pct}%</span>
      </div>
      <div className="h-2 rounded-full bg-field overflow-hidden"><div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${pct}%` }} /></div>
      <p className="text-xs text-faint">
        {ratio >= 1 ? (hard || overage == null ? 'Limite atingido — bloqueado.' : 'Acima do incluído — cobrando excedente.') : hint ?? ''}
      </p>
    </div>
  );
}
