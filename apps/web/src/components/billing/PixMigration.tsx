'use client';
import { useState } from 'react';
import { QrCode, Eye, Play, CopyX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { toast } from '@/components/ui/Toast';
import { usePixEnroll, usePixSettings, useSetPixSettings, useResolveDuplicates, type DuplicateFix, type PixEnrollRow } from '@/lib/hooks';

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('pt-BR');
const RESULTADO: Record<PixEnrollRow['result'], { label: string; cls: string }> = {
  would_enroll: { label: 'Vai criar assinatura', cls: 'text-accent-ink' },
  enrolled: { label: 'Migrado', cls: 'text-ok' },
  would_link: { label: 'Vai reaproveitar a assinatura que já está no Asaas', cls: 'text-accent-ink' },
  linked: { label: 'Vinculado à assinatura do Asaas', cls: 'text-ok' },
  remote_duplicate: { label: 'Assinatura em dobro no Asaas', cls: 'text-danger-ink' },
  no_document: { label: 'Falta CPF/CNPJ — o cliente vê o aviso no painel', cls: 'text-warn-ink' },
  not_live: { label: 'Assinatura suspensa/cancelada', cls: 'text-muted' },
  no_price: { label: 'Sem valor', cls: 'text-muted' },
  already: { label: 'Já tem gateway', cls: 'text-muted' },
  free: { label: 'Gratuito/personalizado', cls: 'text-muted' },
  error: { label: 'Erro', cls: 'text-danger-ink' },
};

/**
 * Migração da cobrança manual para a mensalidade por Pix no Asaas (docs/05#migração-para-o-asaas).
 * Sempre começa pela prévia: quem entra, com que valor e vencimento (o mesmo de hoje), e quem
 * fica de fora e por quê. Migrar cria a assinatura no Asaas e o lembrete por e-mail sai sozinho.
 */
export function PixMigration() {
  const enroll = usePixEnroll();
  const settings = usePixSettings();
  const setSettings = useSetPixSettings();
  const cfg = settings.data;
  const [confirmarLiberar, setConfirmarLiberar] = useState<boolean | null>(null);
  const [linhas, setLinhas] = useState<PixEnrollRow[] | null>(null);
  const [previa, setPrevia] = useState(true);
  const [confirmar, setConfirmar] = useState(false);
  /** "Migrar só este": um cliente da prévia (ex.: quem vence primeiro, para testar de verdade) */
  const [umSo, setUmSo] = useState<PixEnrollRow | null>(null);
  const aMigrar = linhas?.filter((l) => l.result === 'would_enroll' || l.result === 'would_link') ?? [];
  const aVincular = aMigrar.filter((l) => l.result === 'would_link').length;

  const migrarUm = async (l: PixEnrollRow) => {
    try {
      const [r] = await enroll.mutateAsync({ dryRun: false, tenantId: l.tenantId });
      if (r) setLinhas((ls) => ls?.map((x) => (x.tenantId === r.tenantId ? r : x)) ?? null);
      if (r?.result === 'enrolled' || r?.result === 'linked') toast.ok(r.result === 'linked' ? `${l.tenant} vinculado à assinatura que já estava no Asaas` : `${l.tenant} migrado para o Pix automático`);
      else toast.err(r?.error ?? 'Não foi possível migrar este cliente');
    } catch (err) { toast.err(err); }
  };

  const rodar = async (dryRun: boolean) => {
    try {
      const r = await enroll.mutateAsync({ dryRun });
      setLinhas(r); setPrevia(dryRun);
      if (!dryRun) {
        const ok = r.filter((l) => l.result === 'enrolled' || l.result === 'linked').length;
        const erros = r.filter((l) => l.result === 'error').length;
        if (erros) toast.err(`${ok} migrado(s), ${erros} com erro — veja a lista`); else toast.ok(`${ok} cliente(s) migrado(s) para o Pix automático`);
      }
    } catch (err) { toast.err(err); }
  };

  return (
    <section className="rounded-2xl bg-panel border border-line p-4 space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h3 className="font-display font-semibold text-ink flex items-center gap-1.5"><QrCode size={16} className="text-accent" /> Mensalidade por Pix (Asaas)</h3>
          <p className="text-[12.5px] text-muted">
            Passa quem paga hoje por cobrança manual para a assinatura recorrente no Asaas — mesmo valor contratado e mesmo vencimento, sem ação do cliente.
            Antes de cada vencimento o cliente recebe o Pix por e-mail e vê o aviso no painel. Vencida sem pagar: carência do plano e depois suspensão do envio.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" icon={<Eye size={14} />} loading={enroll.isPending && previa} loadingText="Conferindo…" onClick={() => rodar(true)}>Ver prévia</Button>
          <Button icon={<Play size={14} />} disabled={!previa || !aMigrar.length} onClick={() => setConfirmar(true)}>Migrar {aMigrar.length || ''} cliente(s)</Button>
        </div>
      </div>

      {cfg && (
        <div className={cn('rounded-xl border px-3 py-2.5 flex flex-wrap items-center gap-3', cfg.clientBilling ? 'border-ok/40 bg-ok/5' : 'border-line bg-field/50')}>
          <div className="flex-1 min-w-[240px] text-[12.5px]">
            <div className="font-medium text-ink text-sm">{cfg.clientBilling ? 'Liberada para os clientes' : 'Escondida dos clientes'}</div>
            {!cfg.asaasConfigured
              ? <p className="text-warn-ink">Sem chave do Asaas no servidor (ASAAS_API_KEY): nada funciona até configurar.</p>
              : cfg.clientBilling
                ? <p className="text-muted">Quem não tem CPF/CNPJ vê o aviso para informar e entra no Pix automático; o “Assinar” do plano cobra pelo Asaas{cfg.autoEnroll ? '; a migração diária automática está ligada' : ''}.</p>
                : <p className="text-muted">Nenhum aviso de pagamento automático para os clientes e o “Assinar” não usa o Asaas. Quem você já migrou continua com a mensalidade e os lembretes.</p>}
          </div>
          <Button size="sm" variant={cfg.clientBilling ? 'ghost' : 'primary'} disabled={!cfg.asaasConfigured} loading={setSettings.isPending} onClick={() => setConfirmarLiberar(!cfg.clientBilling)}>
            {cfg.clientBilling ? 'Esconder dos clientes' : 'Liberar para os clientes'}
          </Button>
        </div>
      )}

      {cfg && (
        <div className={cn('rounded-xl border px-3 py-2.5 flex flex-wrap items-center gap-3', cfg.billingNoticesPaused ? 'border-warn/40 bg-warn-soft/40' : 'border-line bg-field/50')}>
          <div className="flex-1 min-w-[240px] text-[12.5px]">
            <div className="font-medium text-ink text-sm">{cfg.billingNoticesPaused ? 'Avisos de cobrança pausados' : 'Avisos de cobrança ligados'}</div>
            <p className="text-muted">
              {cfg.billingNoticesPaused
                ? 'Os clientes não veem a faixa da mensalidade nem “Pagamento pendente”, não recebem nossos e-mails de lembrete, atraso ou suspensão, e ninguém é marcado em atraso ou suspenso sozinho. A cobrança no Asaas continua (e o Asaas manda os avisos dele).'
                : 'Faixa da mensalidade no painel, e-mails de lembrete e atraso, e suspensão do envio quando a carência acaba.'}
            </p>
          </div>
          <Button size="sm" variant={cfg.billingNoticesPaused ? 'primary' : 'ghost'} loading={setSettings.isPending}
            onClick={() => setSettings.mutateAsync({ billingNoticesPaused: !cfg.billingNoticesPaused }).then((r) => toast.ok(r.billingNoticesPaused ? 'Avisos de cobrança pausados' : 'Avisos de cobrança religados')).catch(toast.err)}>
            {cfg.billingNoticesPaused ? 'Religar avisos' : 'Pausar avisos'}
          </Button>
        </div>
      )}

      {linhas && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="py-2 pr-4">Cliente</th><th className="py-2 pr-4">Plano</th><th className="py-2 pr-4 text-right">Valor</th><th className="py-2 pr-4">1º vencimento</th><th className="py-2">Situação</th><th className="py-2" /></tr></thead>
            <tbody className="divide-y divide-line">
              {linhas.map((l) => (
                <tr key={l.tenantId}>
                  <td className="py-2 pr-4 text-ink">{l.tenant}</td>
                  <td className="py-2 pr-4 text-muted">{l.plan}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{brl(l.value)}</td>
                  <td className="py-2 pr-4 tabular-nums">{l.dueDate ? dataBR(l.dueDate) : '—'}</td>
                  <td className={cn('py-2', RESULTADO[l.result].cls)}>
                    {RESULTADO[l.result].label}{l.error ? `: ${l.error}` : ''}
                    {l.remote?.map((r) => (
                      <div key={r.id} className="text-[11.5px] text-muted">
                        {r.ours ? 'Atendo' : 'Antiga'} · {r.billingType === 'UNDEFINED' ? 'cliente escolhe' : r.billingType.toLowerCase()} · {brl(r.value)}{Math.abs(r.value - l.value) > 0.009 && <span className="text-warn-ink"> (contratado aqui: {brl(l.value)})</span>} · próxima {dataBR(r.nextDueDate)} · <span className="font-mono">{r.id}</span>
                      </div>
                    ))}
                  </td>
                  <td className="py-2 text-right">{(l.result === 'would_enroll' || l.result === 'would_link') && <Button size="sm" variant="ghost" onClick={() => setUmSo(l)}>{l.result === 'would_link' ? 'Vincular só este' : 'Migrar só este'}</Button>}</td>
                </tr>
              ))}
              {!linhas.length && <tr><td colSpan={6} className="py-6 text-center text-muted">Ninguém na cobrança manual para migrar.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <Duplicadas />

      <ConfirmDialog
        open={confirmarLiberar !== null}
        onClose={() => setConfirmarLiberar(null)}
        title={confirmarLiberar ? 'Liberar a cobrança por Pix' : 'Esconder a cobrança por Pix'}
        confirmLabel={confirmarLiberar ? 'Liberar' : 'Esconder'}
        text={confirmarLiberar
          ? 'Os clientes sem CPF/CNPJ passam a ver o aviso para ativar o pagamento automático (ao informar, a assinatura é criada no Asaas) e o “Assinar” do plano cobra pelo Asaas. Confirme que o webhook já está configurado no painel do Asaas.'
          : 'O aviso de pagamento automático some para os clientes e o “Assinar” deixa de usar o Asaas. Quem já foi migrado continua com a mensalidade, os lembretes e o “Pagar”.'}
        onConfirm={() => setSettings.mutateAsync({ clientBilling: !!confirmarLiberar }).then(() => toast.ok(confirmarLiberar ? 'Cobrança por Pix liberada para os clientes' : 'Cobrança por Pix escondida dos clientes')).catch(toast.err)}
      />

      <ConfirmDialog
        open={!!umSo}
        onClose={() => setUmSo(null)}
        title={`Migrar ${umSo?.tenant ?? ''}`}
        confirmLabel="Migrar"
        text={umSo ? (umSo.result === 'would_link'
          ? `Liga ${umSo.tenant} à assinatura que já existe no Asaas (${brl(umSo.remote?.[0]?.value ?? umSo.value)}/mês, próximo vencimento ${umSo.dueDate ? dataBR(umSo.dueDate) : '—'}). Nada é criado nem cobrado de novo; valor e forma de pagamento continuam os do Asaas. Os outros clientes não mudam.`
          : `Cria a assinatura no Asaas de ${brl(umSo.value)}/mês com 1º vencimento em ${umSo.dueDate ? dataBR(umSo.dueDate) : '—'}. Se vence em até 5 dias, o e-mail com o Pix sai agora. Os outros clientes não mudam.`) : ''}
        onConfirm={() => (umSo ? migrarUm(umSo) : undefined)}
      />

      <ConfirmDialog
        open={confirmar}
        onClose={() => setConfirmar(false)}
        title="Migrar para o Pix automático"
        confirmLabel={`Migrar ${aMigrar.length}`}
        text={`${aMigrar.length - aVincular} cliente(s) ganham assinatura nova no Asaas, com o vencimento que cada um já tem${aVincular ? `; ${aVincular} já tinham assinatura ativa no Asaas e só serão vinculados (nada é criado nem cobrado de novo)` : ''}. Assinatura em dobro no Asaas fica de fora até você cancelar a extra.`}
        onConfirm={() => rodar(false)}
      />
    </section>
  );
}

const FORMA = (b: string) => (b === 'UNDEFINED' ? 'cliente escolhe' : b.toLowerCase());
const cobrancas = (ps: { dueDate: string; value: number }[]) => ps.map((p) => `${dataBR(p.dueDate)} (${brl(p.value)})`).join(', ');

/**
 * Assinatura em dobro no Asaas (docs/05#assinatura-em-dobro): o cliente tinha a do Vogo antigo e
 * ganhou outra. Fica a do Atendo (ou, sem ela, a que recebeu por último); as cobranças em aberto
 * repetidas somem. Cobrança antiga em aberto de antes disso é dívida de verdade e fica.
 */
function Duplicadas() {
  const resolve = useResolveDuplicates();
  const [linhas, setLinhas] = useState<DuplicateFix[] | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const aCorrigir = linhas?.filter((l) => l.result === 'would_fix') ?? [];

  const rodar = async (dryRun: boolean) => {
    try {
      const r = await resolve.mutateAsync({ dryRun });
      setLinhas(r);
      if (!dryRun) {
        const ok = r.filter((l) => l.result === 'fixed').length;
        const erros = r.filter((l) => l.result === 'error').length;
        if (erros) toast.err(`${ok} corrigido(s), ${erros} com erro — veja a lista`); else toast.ok(`${ok} cliente(s) corrigido(s)`);
      }
    } catch (err) { toast.err(err); }
  };

  return (
    <div className="rounded-xl border border-line px-3 py-2.5 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[240px] text-[12.5px]">
          <div className="font-medium text-ink text-sm flex items-center gap-1.5"><CopyX size={14} className="text-danger" /> Assinaturas em dobro no Asaas</div>
          <p className="text-muted">Clientes com mais de uma assinatura ativa no mesmo CPF/CNPJ (a do Vogo antigo e a nova). Fica uma; as cobranças repetidas são excluídas. Cobrança antiga em aberto de antes disso continua.</p>
        </div>
        <Button size="sm" variant="ghost" icon={<Eye size={14} />} loading={resolve.isPending && !confirmar} loadingText="Procurando…" onClick={() => rodar(true)}>Procurar</Button>
        <Button size="sm" disabled={!aCorrigir.length} onClick={() => setConfirmar(true)}>Corrigir {aCorrigir.length || ''}</Button>
      </div>
      {linhas && !linhas.length && <p className="text-[12.5px] text-ok">Nenhuma assinatura em dobro.</p>}
      {linhas?.map((l) => (
        <div key={l.tenantId} className="text-[12.5px] border-t border-line pt-2">
          <div className="font-medium text-ink">{l.tenant} <span className={cn('font-normal', l.result === 'fixed' ? 'text-ok' : l.result === 'error' ? 'text-danger-ink' : 'text-muted')}>{l.result === 'fixed' ? '· corrigido' : l.result === 'error' ? `· erro: ${l.error}` : ''}</span></div>
          {l.result !== 'error' && (
            <>
              <div className="text-muted">Fica: {l.keep.ours ? 'a do Atendo' : 'a que recebeu por último'} · {FORMA(l.keep.billingType)} · {brl(l.keep.value)} · cobra a partir de {dataBR(l.keep.from)} · <span className="font-mono">{l.keep.id}</span></div>
              {l.extras.map((e) => (
                <div key={e.id} className="text-muted">
                  {e.action === 'delete' ? 'Exclui' : `Encerra em ${dataBR(e.endDate!)}`}: {FORMA(e.billingType)} · {brl(e.value)} · <span className="font-mono">{e.id}</span>
                  {!!e.deletePayments.length && <span className="text-danger-ink"> — exclui {cobrancas(e.deletePayments)}</span>}
                  {!!e.keepPayments.length && <span className="text-warn-ink"> — mantém em aberto {cobrancas(e.keepPayments)}</span>}
                </div>
              ))}
            </>
          )}
        </div>
      ))}
      <ConfirmDialog
        open={confirmar}
        onClose={() => setConfirmar(false)}
        title="Corrigir assinaturas em dobro"
        confirmLabel={`Corrigir ${aCorrigir.length}`}
        text={`Exclui ou encerra no Asaas as assinaturas extras de ${aCorrigir.length} cliente(s) e apaga ${aCorrigir.reduce((a, l) => a + l.extras.reduce((b, e) => b + e.deletePayments.length, 0), 0)} cobrança(s) repetida(s). Não dá para desfazer pelo painel.`}
        danger
        onConfirm={() => rodar(false)}
      />
    </div>
  );
}
