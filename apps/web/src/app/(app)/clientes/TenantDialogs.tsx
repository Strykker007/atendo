'use client';
import { useState } from 'react';
import { cn, formatDoc, formatPhoneBR, formatCep } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import { useCreateTenant, useUpdateTenant, useSetTenantActive, usePlans, useTenantTemplates, type TenantRow, type TenantProfile } from '@/lib/hooks';
import { STATUS, fmtDoc, mudarAcesso, planoLabel } from './clientes-utils';

/** "AAAA-MM-DD" do vencimento no horário de Brasília (o input de data e a API falam assim). */
const diaSP = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

type BulkResult = { tenant: TenantRow; status: 'ok' | 'pulado' | 'erro'; detalhe: string };

/**
 * Alterar vários clientes de uma vez (docs/08-frontend.md → clientes). Aplica, cliente a cliente,
 * as mesmas rotas da edição individual (`PATCH /tenants/:id`, ativar/desativar): cada um passa
 * pelas mesmas regras (gratuito cancela Stripe, vencimento de gateway não se edita…) e a falha de
 * um não derruba os outros — no fim, a lista do que mudou, do que foi pulado e por quê.
 * Só vai o que foi escolhido; "Não alterar" deixa o campo como está em cada cliente.
 */
export function BulkTenantsDialog({ tenants, onClose, onDone }: { tenants: TenantRow[]; onClose: () => void; onDone: () => void }) {
  const plans = usePlans();
  const update = useUpdateTenant();
  const acesso = useSetTenantActive();
  const [f, setF] = useState({ planId: '', subscriptionStatus: '', vencimento: '', billingType: '' as '' | TenantRow['billingType'], acesso: '' as '' | 'ativar' | 'desativar', cancelBilling: false });
  const [rodando, setRodando] = useState<number | null>(null);
  const [resultado, setResultado] = useState<BulkResult[] | null>(null);
  const nada = !f.planId && !f.subscriptionStatus && !f.vencimento && !f.billingType && !f.acesso;
  const plano = plans.data?.find((p) => p.id === f.planId);

  async function aplicar() {
    const mudancas = [
      plano && `plano → ${plano.name}`,
      f.subscriptionStatus && `assinatura → ${STATUS[f.subscriptionStatus][0]}`,
      f.vencimento && `vencimento → ${f.vencimento.split('-').reverse().join('/')}`,
      f.billingType && `cobrança → ${f.billingType === 'INDIVIDUAL' ? 'uma assinatura' : 'por empresa'}`,
      f.acesso && (f.acesso === 'ativar' ? 'reativar' : `desativar${f.cancelBilling ? ' e cancelar a cobrança' : ''}`),
    ].filter(Boolean).join('\n• ');
    if (!confirm(`Aplicar em ${tenants.length} cliente${tenants.length === 1 ? '' : 's'}?\n\n• ${mudancas}${f.acesso === 'desativar' ? '\n\nDesativar desconecta a equipe, exclui os números QR da Evolution e para de receber e enviar.' : ''}`)) return;
    const out: BulkResult[] = [];
    for (const [i, t] of tenants.entries()) {
      setRodando(i + 1);
      const pulos: string[] = [];
      const body: Parameters<typeof update.mutateAsync>[0] = { id: t.id };
      if (f.planId && f.planId !== t.subscription?.plan.id) body.planId = f.planId;
      if (f.subscriptionStatus) {
        if (!t.subscription && !body.planId) pulos.push('sem assinatura para mudar o status');
        else if (f.subscriptionStatus !== t.subscription?.status) body.subscriptionStatus = f.subscriptionStatus;
      }
      if (f.vencimento) {
        if (!t.subscription) pulos.push('sem assinatura para ter vencimento');
        else if (t.subscription.gateway) pulos.push(`vencimento controlado pelo ${t.subscription.gateway === 'stripe' ? 'Stripe' : 'Asaas'}`);
        else if (f.vencimento !== diaSP(t.subscription.currentPeriodEnd)) body.currentPeriodEnd = f.vencimento;
      }
      if (f.billingType && f.billingType !== t.billingType) body.billingType = f.billingType;
      try {
        const feito: string[] = [];
        if (Object.keys(body).length > 1) { await update.mutateAsync(body); feito.push('dados atualizados'); }
        const ativo = f.acesso === 'ativar';
        if (f.acesso && ativo !== t.isActive) {
          const sub = t.subscription;
          const cobra = !ativo && f.cancelBilling && !!sub && sub.status !== 'canceled' && !sub.plan.isFree;
          const r = await acesso.mutateAsync({ id: t.id, active: ativo, cancelBilling: cobra });
          feito.push(ativo ? 'reativado' : r.billing?.canceled ? 'desativado e cobrança cancelada' : 'desativado');
          if (r.billing?.error) pulos.push(`cobrança não cancelada: ${r.billing.error}`);
        }
        const detalhe = [...feito, ...pulos].join(' · ') || 'já estava assim';
        out.push({ tenant: t, status: feito.length ? 'ok' : 'pulado', detalhe });
      } catch (err) {
        out.push({ tenant: t, status: 'erro', detalhe: err instanceof Error ? err.message : String(err) });
      }
    }
    setRodando(null);
    setResultado(out);
    const erros = out.filter((r) => r.status === 'erro').length;
    if (erros) toast.warn(`${erros} cliente${erros === 1 ? '' : 's'} com erro — veja a lista`);
    else toast.ok('Alteração em massa concluída');
  }

  const cor = { ok: 'text-ok', pulado: 'text-muted', erro: 'text-danger-ink' } as const;
  return (
    <Modal open onClose={rodando ? () => {} : resultado ? onDone : onClose} title={`Alterar ${tenants.length} cliente${tenants.length === 1 ? '' : 's'}`} width="max-w-2xl">
      {resultado ? (
        <div className="space-y-3">
          <ul className="max-h-[50vh] overflow-y-auto divide-y divide-line rounded-lg border border-line text-[13px]">
            {resultado.map((r) => (
              <li key={r.tenant.id} className="flex items-baseline gap-2 px-3 py-1.5">
                <span className="font-medium text-ink truncate">{r.tenant.name}</span>
                <span className={cn('ml-auto text-right text-[12px]', cor[r.status])}>{r.detalhe}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end"><Button onClick={onDone}>Fechar</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-[12px] text-muted">Só muda o que você escolher; o resto fica como está em cada cliente. {tenants.slice(0, 6).map((t) => t.name).join(', ')}{tenants.length > 6 ? ` e mais ${tenants.length - 6}` : ''}.</p>
          <div className="grid sm:grid-cols-2 gap-3 items-start">
            <Field label="Plano" hint={plano?.isFree ? 'Gratuito: quem pagava pelo Stripe tem a cobrança cancelada.' : f.planId ? 'Passa a valer o preço de tabela do plano.' : undefined}>
              <select className={inputCls} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>
                <option value="">Não alterar</option>
                {plans.data?.map((p) => <option key={p.id} value={p.id}>{planoLabel(p, '/mês')}</option>)}
              </select>
            </Field>
            <Field label="Assinatura">
              <select className={inputCls} value={f.subscriptionStatus} onChange={(e) => setF({ ...f, subscriptionStatus: e.target.value })}>
                <option value="">Não alterar</option>
                {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="Vencimento do plano" hint="Clientes no Stripe/Asaas são pulados: a data vem da cobrança.">
              <input type="date" className={inputCls} value={f.vencimento} onChange={(e) => setF({ ...f, vencimento: e.target.value })} />
            </Field>
            <Field label="Cobrança das empresas">
              <select className={inputCls} value={f.billingType} onChange={(e) => setF({ ...f, billingType: e.target.value as typeof f.billingType })}>
                <option value="">Não alterar</option>
                <option value="INDIVIDUAL">Uma assinatura (preço fixo)</option>
                <option value="CONSOLIDATED_GROUP">Grupo: cobra por empresa ativa</option>
              </select>
            </Field>
            <Field label="Acesso">
              <select className={inputCls} value={f.acesso} onChange={(e) => setF({ ...f, acesso: e.target.value as typeof f.acesso })}>
                <option value="">Não alterar</option>
                <option value="ativar">Reativar</option>
                <option value="desativar">Desativar</option>
              </select>
            </Field>
            {f.acesso === 'desativar' && (
              <label className="flex items-center gap-2 text-[13px] text-ink sm:mt-7">
                <input type="checkbox" checked={f.cancelBilling} onChange={(e) => setF({ ...f, cancelBilling: e.target.checked })} className="accent-accent" />
                Cancelar também a assinatura paga
              </label>
            )}
          </div>
          <p className="text-[11px] text-faint">Personalização de valor, empresas e cobrança de ativação continuam por cliente. Perfis, respostas e fluxos em massa: Modelos de perfil → Aplicar.</p>
          <div className="flex items-center justify-end gap-2">
            {rodando && <span className="mr-auto text-[12px] text-muted tnum">Aplicando {rodando} de {tenants.length}…</span>}
            <Button variant="ghost" onClick={onClose} disabled={!!rodando}>Cancelar</Button>
            <Button onClick={() => void aplicar()} disabled={nada} loading={!!rodando} loadingText="Aplicando…">Aplicar</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Criado com plano pago: já abre a cobrança de ativação (instalação + 1ª mensalidade). */
export function CreateTenantModal({ open, onClose, onCriado }: { open: boolean; onClose: () => void; onCriado: (tenantId: string) => void }) {
  const plans = usePlans();
  const create = useCreateTenant();
  const templates = useTenantTemplates(open);
  const [f, setF] = useState({ name: '', slug: '', planId: '', adminName: '', adminEmail: '', adminPassword: '', templateId: '' });
  // modelo padrão vem escolhido; 'none' = nenhum (a API usaria o padrão se o campo faltasse)
  const padrao = templates.data?.find((t) => t.isDefault)?.id ?? 'none';
  const templateId = f.templateId || padrao;
  const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return (
    <Modal open={open} onClose={onClose} title="Novo cliente">
      <form onSubmit={(e) => { e.preventDefault(); create.mutateAsync({ ...f, adminPassword: f.adminPassword || undefined, templateId: templateId === 'none' ? null : templateId, planId: f.planId || (plans.data?.[0]?.id ?? '') }).then((t) => { toast.ok(f.adminPassword ? 'Cliente criado' : `Cliente criado — convite enviado para ${f.adminEmail}`); onClose(); const plano = plans.data?.find((p) => p.id === (f.planId || plans.data?.[0]?.id)); if (plano && !plano.isFree) onCriado(t.id); }).catch(toast.err); }} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Nome da empresa" hint="Como o cliente é conhecido. Aparece para ele no painel.">
            <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: slugify(e.target.value) })} required autoFocus placeholder="Farmácia Bem Estar" />
          </Field>
          <Field label="Identificador" hint="Gerado do nome; letras, números e hífen. Use para achar o cliente no suporte.">
            <input className={inputCls} value={f.slug} onChange={(e) => setF({ ...f, slug: slugify(e.target.value) })} required pattern="[a-z0-9-]{3,40}" placeholder="farmacia-bem-estar" />
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Plano inicial">
            <select className={inputCls} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>{plans.data?.map((p) => <option key={p.id} value={p.id}>{planoLabel(p, '/mês')}</option>)}</select>
          </Field>
          <Field label="Modelo de perfil" hint="Perfis, respostas rápidas e fluxos com que o cliente já nasce.">
            <select className={inputCls} value={templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}>
              {templates.data?.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? ' (padrão)' : ''}</option>)}
              <option value="none">Nenhum — só os perfis do catálogo</option>
            </select>
          </Field>
        </div>
        <div className="text-xs font-semibold uppercase tracking-wider text-muted pt-1">Administrador do cliente</div>
        <p className="text-[11px] text-muted -mt-2">É a pessoa que vai gerenciar a conta: cadastra os números, a equipe e as respostas. Ela entra com o e-mail abaixo.</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Nome"><input className={inputCls} value={f.adminName} onChange={(e) => setF({ ...f, adminName: e.target.value })} required placeholder="Maria Souza" /></Field>
          <Field label="E-mail" hint="É por aqui que ele entra no painel."><input type="email" className={inputCls} value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} required placeholder="maria@farmaciabemestar.com.br" /></Field>
        </div>
        <Field label="Senha inicial (opcional)" hint="Vazio = o admin recebe um convite por e-mail para criar a própria senha."><input type="text" className={inputCls} value={f.adminPassword} onChange={(e) => setF({ ...f, adminPassword: e.target.value })} minLength={8} /></Field>
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={create.isPending} loadingText="Criando…">Criar cliente</Button>
        </div>
      </form>
    </Modal>
  );
}

export function EditTenantModal({ tenant, onClose }: { tenant: TenantRow; onClose: () => void }) {
  const plans = usePlans();
  const update = useUpdateTenant();
  const acesso = useSetTenantActive();
  const [f, setF] = useState({
    name: tenant.name,
    planId: tenant.subscription?.plan.id ?? '',
    subscriptionStatus: tenant.subscription?.status ?? 'active',
    isActive: tenant.isActive,
    billingType: tenant.billingType,
  });
  const vencimentoInicial = tenant.subscription ? diaSP(tenant.subscription.currentPeriodEnd) : '';
  const [vencimento, setVencimento] = useState(vencimentoInicial);
  const [perfil, setPerfil] = useState<Record<keyof TenantProfile, string>>(() => ({
    legalName: tenant.legalName ?? '', document: fmtDoc(tenant.document), contactName: tenant.contactName ?? '', billingEmail: tenant.billingEmail ?? '',
    phone: tenant.phone ?? '', zipCode: tenant.zipCode ?? '', street: tenant.street ?? '', addressNumber: tenant.addressNumber ?? '', complement: tenant.complement ?? '',
    district: tenant.district ?? '', city: tenant.city ?? '', state: tenant.state ?? '', notes: tenant.notes ?? '',
  }));
  const campo = (k: keyof TenantProfile, mascara?: (v: string) => string) => ({ value: mascara ? mascara(perfil[k] ?? '') : perfil[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setPerfil({ ...perfil, [k]: mascara ? mascara(e.target.value) : e.target.value }) });
  // com gateway, a data vem do Stripe/Asaas e o webhook sobrescreveria a edição
  const gateway = tenant.subscription?.gateway;
  return (
    <Modal open onClose={onClose} title={`Editar ${tenant.name}`} width="max-w-2xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // ativo/desativado vai pela rota própria, com os efeitos confirmados (mudarAcesso)
          update.mutateAsync({ id: tenant.id, ...f, isActive: undefined, planId: f.planId || undefined, billingType: f.billingType !== tenant.billingType ? f.billingType : undefined, profile: perfil, ...(vencimento && vencimento !== vencimentoInicial && { currentPeriodEnd: vencimento }) })
            .then(async () => {
              if (f.isActive !== tenant.isActive && !(await mudarAcesso(tenant, f.isActive, acesso))) return;
              toast.ok('Cliente atualizado');
              onClose();
            })
            .catch(toast.err);
        }}
        className="space-y-4"
      >
        <Field label="Nome da empresa"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        <Field label="Identificador" hint="Não muda: já foi usado em cadastro e suporte."><input className={cn(inputCls, 'opacity-60')} value={tenant.slug} disabled /></Field>
        <div className="grid sm:grid-cols-2 gap-3 items-start">
          <Field label="Plano">
            <select className={inputCls} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>
              {!tenant.subscription && <option value="">Sem plano</option>}
              {plans.data?.map((p) => <option key={p.id} value={p.id}>{planoLabel(p, '/mês')}</option>)}
            </select>
          </Field>
          <Field
            label="Assinatura"
            hint={plans.data?.find((p) => p.id === f.planId)?.isFree && f.planId !== tenant.subscription?.plan.id
              ? 'Plano gratuito: a assinatura fica ativa, sem cartão. Se o cliente pagava pelo Stripe, essa cobrança é cancelada.'
              : 'Trocar de plano passa a valer o preço de tabela do novo.'}
          >
            <select className={inputCls} value={f.subscriptionStatus} onChange={(e) => setF({ ...f, subscriptionStatus: e.target.value })} disabled={!tenant.subscription}>
              {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
        </div>
        {tenant.subscription && (
          <Field
            label="Vencimento do plano"
            hint={gateway
              ? `Controlado pelo ${gateway === 'stripe' ? 'Stripe' : 'Asaas'}: muda sozinho a cada cobrança paga.`
              : 'Até quando o plano vale. Vale o dia inteiro (horário de Brasília). Ao renovar, avance a data.'}
          >
            <input type="date" className={cn(inputCls, 'sm:w-56', gateway && 'opacity-60')} value={vencimento} onChange={(e) => setVencimento(e.target.value)} disabled={!!gateway} required={!gateway} />
          </Field>
        )}

        <Field
          label="Cobrança das empresas"
          hint={f.billingType === 'CONSOLIDATED_GROUP'
            ? `O valor da assinatura é o plano × empresas ativas que herdam a assinatura${tenant.subscription && tenant.subscription.units > 1 ? ` (hoje ${tenant.subscription.units})` : ''}. Empresa com assinatura própria se configura em Empresas.`
            : 'Preço cheio do plano, com quantas empresas tiver.'}
        >
          <select className={cn(inputCls, 'sm:w-72')} value={f.billingType} onChange={(e) => setF({ ...f, billingType: e.target.value as TenantRow['billingType'] })}>
            <option value="INDIVIDUAL">Uma assinatura (preço fixo)</option>
            <option value="CONSOLIDATED_GROUP">Grupo: cobra por empresa ativa</option>
          </select>
        </Field>

        <div className="text-xs font-semibold uppercase tracking-wider text-muted pt-1">Dados cadastrais</div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Razão social"><input className={inputCls} {...campo('legalName')} maxLength={150} /></Field>
          <Field label="CPF / CNPJ"><input className={inputCls} {...campo('document', formatDoc)} maxLength={18} inputMode="numeric" placeholder="00.000.000/0000-00" /></Field>
          <Field label="Responsável" hint="Quem responde pela conta."><input className={inputCls} {...campo('contactName')} maxLength={80} /></Field>
          <Field label="Telefone"><input className={inputCls} {...campo('phone', formatPhoneBR)} maxLength={15} inputMode="tel" placeholder="(11) 99999-9999" /></Field>
          <Field label="E-mail financeiro" hint="Para cobrança e avisos. Não é o login."><input type="email" className={inputCls} {...campo('billingEmail')} maxLength={120} /></Field>
          <Field label="CEP"><input className={inputCls} {...campo('zipCode', formatCep)} maxLength={9} inputMode="numeric" placeholder="00000-000" /></Field>
        </div>
        <div className="grid sm:grid-cols-[1fr_7rem] gap-3">
          <Field label="Endereço"><input className={inputCls} {...campo('street')} maxLength={150} placeholder="Rua, avenida…" /></Field>
          <Field label="Número"><input className={inputCls} {...campo('addressNumber')} maxLength={20} /></Field>
        </div>
        <div className="grid sm:grid-cols-[1fr_1fr_1fr_4.5rem] gap-3">
          <Field label="Complemento"><input className={inputCls} {...campo('complement')} maxLength={80} /></Field>
          <Field label="Bairro"><input className={inputCls} {...campo('district')} maxLength={80} /></Field>
          <Field label="Cidade"><input className={inputCls} {...campo('city')} maxLength={80} /></Field>
          <Field label="UF"><input className={cn(inputCls, 'uppercase')} {...campo('state')} maxLength={2} /></Field>
        </div>
        <Field label="Observações" hint="Só você vê."><textarea className={cn(inputCls, 'min-h-[4.5rem]')} {...campo('notes')} maxLength={2000} /></Field>

        <Field label="Acesso" hint="Desativado: a equipe não entra, os números QR são excluídos e nada é recebido nem enviado — conversas e histórico ficam guardados. Ao salvar, confirma os efeitos e a cobrança.">
          <div className="flex gap-2">
            {[[true, 'Ativo'], [false, 'Desativado']].map(([v, l]) => (
              <button key={String(v)} type="button" onClick={() => setF({ ...f, isActive: v as boolean })} className={cn('rounded-lg border px-3 py-1.5 text-[13px]', f.isActive === v ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-field')}>{l as string}</button>
            ))}
          </div>
        </Field>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={update.isPending} loadingText="Salvando…">Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}
