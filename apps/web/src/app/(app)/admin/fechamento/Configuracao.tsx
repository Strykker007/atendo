'use client';
import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Copy } from 'lucide-react';
import { FINANCE_FREQUENCIES, FINANCE_FREQUENCY_LABEL, FINANCE_SECTION_HINT, FINANCE_SECTION_LABEL, FINANCE_SECTIONS, FINANCE_TAX_BASE_LABEL, FINANCE_TAX_BASES, type FinanceFrequency, type FinanceSection, type FinanceTaxBase } from '@atendo/shared';
import { cn, formatDoc } from '@/lib/utils';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { PercentInput } from '@/components/ui/PercentInput';
import { DateInput, MonthPicker } from '@/components/ui/DatePicker';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useClosingConfig, useClosingWrite, type ClosingConfig } from '@/lib/hooks';
import { Config, Fixo, FornecedorModal, SelectCategoria, SelectFornecedor, SelectMetodo, brl, mesAtual, mesCurto, nomeMes } from './fechamento-utils';

function Secao({ titulo, desc, acao, children }: { titulo: string; desc?: string; acao?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-panel border border-line p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div><h2 className="font-display font-semibold text-ink text-sm">{titulo}</h2>{desc && <p className="text-xs text-muted">{desc}</p>}</div>
        {acao}
      </div>
      {children}
    </section>
  );
}

export function Configuracao() {
  const q = useClosingConfig();
  const w = useClosingWrite();
  const [socio, setSocio] = useState<Config['partners'][number] | 'novo' | null>(null);
  const [fixo, setFixo] = useState<{ item: Config['recurring'][number] | null; folha: boolean } | null>(null);
  const [imposto, setImposto] = useState<Config['taxRules'][number] | 'novo' | null>(null);
  const [categoria, setCategoria] = useState<Config['categories'][number] | 'novo' | null>(null);
  const [fornecedor, setFornecedor] = useState<Config['suppliers'][number] | 'novo' | null>(null);
  const [ajustes, setAjustes] = useState<Config['settings'] | null>(null);
  useEffect(() => { if (q.data && !ajustes) setAjustes(q.data.settings); }, [q.data, ajustes]);
  if (!q.data || !ajustes) return <SkeletonCards count={3} />;
  const cfg = q.data;
  const ativos = cfg.partners.filter((p) => p.isActive);
  const soma = Math.round(ativos.reduce((s, p) => s + p.sharePercent, 0) * 100) / 100;
  const secaoDe = (id: string) => cfg.categories.find((c) => c.id === id)?.section;
  const folha = cfg.recurring.filter((r) => secaoDe(r.category) === 'payroll' || secaoDe(r.category) === 'prolabore');
  const fixos = cfg.recurring.filter((r) => !folha.includes(r));
  const salvarAjustes = () => w.mutateAsync({ path: 'settings', method: 'PUT', body: { ...ajustes, openingDate: ajustes.openingDate || null } }).then(() => toast.ok('Configuração salva'), toast.err);
  const nomeCat = (id: string) => cfg.categories.find((c) => c.id === id)?.name ?? id;

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Secao titulo="Sócios" desc="O que sobra no mês (depois de impostos, custos, folha e reserva) é dividido por estes percentuais." acao={<Button size="sm" icon={<Plus size={14} />} onClick={() => setSocio('novo')}>Sócio</Button>}>
          {!cfg.partners.length ? <p className="text-sm text-faint">Nenhum sócio cadastrado.</p> : (
            <ul className="divide-y divide-line">
              {cfg.partners.map((p) => (
                <li key={p.id} className={cn('flex items-center gap-3 py-2 text-sm', !p.isActive && 'opacity-50')}>
                  <span className="flex-1 min-w-0">
                    <span className="font-medium text-ink">{p.name}{!p.isActive && <span className="text-xs text-muted font-normal"> (inativo)</span>}</span>
                    <span className="block text-[11px] text-muted truncate">{p.userId ? `Conta: ${p.email ?? 'no sistema'}` : 'Sem conta no sistema'}</span>
                  </span>
                  {p.pixKey && <span className="text-xs text-muted hidden sm:inline">Pix: {p.pixKey}</span>}
                  <b className="tnum w-16 text-right">{p.sharePercent.toLocaleString('pt-BR')}%</b>
                  <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => setSocio(p)}><Pencil size={14} /></button>
                </li>
              ))}
            </ul>
          )}
          <p className={cn('text-xs', soma === 100 ? 'text-ok' : 'text-warn-ink')}>Soma dos ativos: {soma.toLocaleString('pt-BR')}%{soma !== 100 && ' — precisa dar 100%'}</p>
        </Secao>

        <Secao titulo="Caixa">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Reserva"><PercentInput value={ajustes.reservePercent} onChange={(v) => setAjustes({ ...ajustes, reservePercent: v })} aria-label="Reserva antes de dividir" /></Field>
            <Field label="Saldo inicial"><MoneyInput value={ajustes.openingBalance} onChange={(v) => setAjustes({ ...ajustes, openingBalance: v ?? 0 })} aria-label="Saldo inicial" /></Field>
            <Field label="Data do saldo"><DateInput value={ajustes.openingDate ?? ''} clearable onChange={(v) => setAjustes({ ...ajustes, openingDate: v || null })} aria-label="Data do saldo inicial" /></Field>
          </div>
          <p className="text-[11px] text-faint">Reserva: % do resultado que fica no caixa antes de dividir. Saldo inicial: quanto tinha na conta na data ao lado — o caixa conta a partir dela.</p>
          <div className="flex justify-end"><Button size="sm" onClick={salvarAjustes} loading={w.isPending}>Salvar</Button></div>
        </Secao>
      </div>

      <Secao titulo="Impostos automáticos" desc="Percentual sobre o que entrou no mês (ex.: Simples Nacional com a alíquota efetiva). Vira uma conta a pagar no próprio mês, vencendo no mês seguinte, e se ajusta sozinha até você pagar ou corrigir o valor pela guia."
        acao={<Button size="sm" icon={<Plus size={14} />} onClick={() => setImposto('novo')}>Imposto</Button>}>
        {!cfg.taxRules.length ? <p className="text-sm text-faint">Nenhum imposto automático. Imposto de valor fixo (taxa, alvará, parcelamento) entra como custo fixo ou lançamento avulso.</p> : (
          <ul className="divide-y divide-line">
            {cfg.taxRules.map((t) => (
              <li key={t.id} className={cn('flex items-center gap-3 py-2 text-sm', !t.isActive && 'opacity-50')}>
                <span className="flex-1 min-w-0"><span className="text-ink font-medium">{t.name}</span> <span className="text-xs text-muted">· {nomeCat(t.categoryId)} · {FINANCE_TAX_BASE_LABEL[t.base].toLowerCase()} · vence dia {t.dueDay} do mês seguinte{!t.isActive && ' · desligado'}</span></span>
                <b className="tnum">{t.percent.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%</b>
                <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => setImposto(t)}><Pencil size={14} /></button>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <ListaFixos titulo="Folha de pagamento e pró-labore" desc="Salários, encargos, benefícios e o pró-labore dos sócios. Entram sozinhos como conta do mês." itens={folha} cats={cfg.categories} onNovo={() => setFixo({ item: null, folha: true })} onEditar={(item) => setFixo({ item, folha: true })} />
      <ListaFixos titulo="Custos e despesas fixos" desc="Servidores, ferramentas, contador, aluguel, parcelamentos… Mensais, trimestrais ou anuais. No mês em que não houver, risque o lançamento." itens={fixos} cats={cfg.categories} onNovo={() => setFixo({ item: null, folha: false })} onEditar={(item) => setFixo({ item, folha: false })} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Secao titulo="Categorias" desc="O grupo decide a linha do fechamento. As de fábrica podem ser renomeadas ou desativadas." acao={<Button size="sm" icon={<Plus size={14} />} onClick={() => setCategoria('novo')}>Categoria</Button>}>
          <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
            {(['tax', 'cost', 'expense', 'payroll', 'prolabore', 'revenue'] as FinanceSection[]).map((g) => (
              <div key={g}>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">{FINANCE_SECTION_LABEL[g]}</p>
                <ul className="divide-y divide-line">
                  {cfg.categories.filter((c) => c.section === g).map((c) => (
                    <li key={c.id} className={cn('flex items-center gap-2 py-1.5 text-sm', !c.isActive && 'opacity-50')}>
                      <span className="flex-1 text-ink">{c.name}{!c.isActive && <span className="text-xs text-muted"> (desativada)</span>}</span>
                      <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => setCategoria(c)}><Pencil size={13} /></button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Secao>

        <Secao titulo="Fornecedores" desc="Para quem você paga: contador, Oracle, Meta, Receita, funcionários…" acao={<Button size="sm" icon={<Plus size={14} />} onClick={() => setFornecedor('novo')}>Fornecedor</Button>}>
          {!cfg.suppliers.length ? <p className="text-sm text-faint">Nenhum fornecedor. Dá para cadastrar também direto no lançamento.</p> : (
            <ul className="divide-y divide-line max-h-[28rem] overflow-y-auto pr-1">
              {cfg.suppliers.map((f) => (
                <li key={f.id} className={cn('flex items-center gap-2 py-1.5 text-sm', !f.isActive && 'opacity-50')}>
                  <span className="flex-1 min-w-0"><span className="text-ink">{f.name}</span>{f.document && <span className="text-xs text-muted tnum"> · {formatDoc(f.document)}</span>}{!f.isActive && <span className="text-xs text-muted"> (inativo)</span>}</span>
                  {f.pixKey && <button type="button" className="text-[11px] text-muted hover:text-ink inline-flex items-center gap-1" title="Copiar chave Pix" onClick={() => navigator.clipboard.writeText(f.pixKey!).then(() => toast.ok('Chave Pix copiada'), toast.err)}><Copy size={11} /> Pix</button>}
                  <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => setFornecedor(f)}><Pencil size={13} /></button>
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </div>

      {socio && <SocioModal socio={socio === 'novo' ? null : socio} outros={ativos.filter((p) => socio === 'novo' || p.id !== socio.id)} cfg={cfg} onClose={() => setSocio(null)} />}
      {fixo && <FixoModal item={fixo.item} folha={fixo.folha} cfg={cfg} onClose={() => setFixo(null)} />}
      {imposto && <ImpostoModal item={imposto === 'novo' ? null : imposto} cfg={cfg} onClose={() => setImposto(null)} />}
      {categoria && <CategoriaModal item={categoria === 'novo' ? null : categoria} onClose={() => setCategoria(null)} />}
      {fornecedor && <FornecedorModal item={fornecedor === 'novo' ? null : fornecedor} onClose={() => setFornecedor(null)} />}
    </div>
  );
}

function ListaFixos({ titulo, desc, itens, cats, onNovo, onEditar }: { titulo: string; desc: string; itens: Config['recurring']; cats: Config['categories']; onNovo: () => void; onEditar: (i: Config['recurring'][number]) => void }) {
  // equivalente mensal: anual conta 1/12 por mês, para o total fazer sentido
  const total = itens.filter((i) => i.isActive).reduce((s, i) => s + i.amount / ({ monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 }[i.frequency] ?? 1), 0);
  const nomeCat = (id: string) => cats.find((c) => c.id === id)?.name ?? id;
  return (
    <Secao titulo={titulo} desc={desc} acao={<Button size="sm" icon={<Plus size={14} />} onClick={onNovo}>Adicionar</Button>}>
      {!itens.length ? <p className="text-sm text-faint">Nada cadastrado.</p> : (
        <ul className="divide-y divide-line">
          {itens.map((i) => (
            <li key={i.id} className={cn('flex items-center gap-3 py-2 text-sm', !i.isActive && 'opacity-50')}>
              <span className="flex-1 min-w-0">
                <span className="text-ink">{i.description}</span>
                <span className="block text-xs text-muted">
                  {[nomeCat(i.category), i.supplier, `${FINANCE_FREQUENCY_LABEL[i.frequency]}, dia ${i.dayOfMonth}`, i.autoPaid && 'débito automático', i.endPeriod && `até ${mesCurto(i.endPeriod)}`, !i.isActive && 'pausado'].filter(Boolean).join(' · ')}
                </span>
              </span>
              <b className="tnum">{brl(i.amount)}</b>
              <button type="button" className="text-faint hover:text-ink p-1" title="Editar" onClick={() => onEditar(i)}><Pencil size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted text-right">Equivale a <b className="text-ink tnum">{brl(total)}</b> por mês</p>
    </Secao>
  );
}

function SocioModal({ socio, outros, cfg, onClose }: { socio: ClosingConfig['partners'][number] | null; outros: ClosingConfig['partners']; cfg: ClosingConfig; onClose: () => void }) {
  const w = useClosingWrite();
  // quanto dos 100% os demais sócios ativos já ocupam: o que falta é a sugestão para este
  const ocupado = Math.round(outros.reduce((s, p) => s + p.sharePercent, 0) * 100) / 100;
  const falta = Math.max(0, Math.round((100 - ocupado) * 100) / 100);
  // conta já usada por outro sócio não aparece: uma pessoa, um cadastro
  const usadas = new Set(cfg.partners.filter((p) => p.userId && p.id !== socio?.id).map((p) => p.userId));
  const contas = cfg.accounts.filter((a) => !usadas.has(a.id));
  const [f, setF] = useState({ userId: socio ? socio.userId ?? '' : contas[0]?.id ?? '', name: socio?.name ?? '', sharePercent: socio?.sharePercent ?? (outros.length ? falta : 0), pixKey: socio?.pixKey ?? '', isActive: socio?.isActive ?? true });
  const total = Math.round((ocupado + (f.isActive ? f.sharePercent : 0)) * 100) / 100;
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body = { ...f, userId: f.userId || null, name: f.userId ? undefined : f.name };
      await w.mutateAsync(socio ? { path: `partners/${socio.id}`, method: 'PUT', body } : { path: 'partners', body });
      onClose();
    } catch (err) { toast.err(err); }
  }
  return (
    <Modal open onClose={onClose} title={socio ? 'Editar sócio' : 'Novo sócio'} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Conta no sistema">
            <select className={inputCls} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} autoFocus>
              {contas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="">Sem conta (só o nome)</option>
            </select>
          </Field>
          {f.userId
            ? <Field label="Nome"><Fixo>{contas.find((a) => a.id === f.userId)?.name ?? socio?.name}</Fixo></Field>
            : <Field label="Nome"><input className={inputCls} value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>}
        </div>
        <p className="text-[11px] text-faint -mt-1">{f.userId ? `Nome e e-mail vêm da conta (${contas.find((a) => a.id === f.userId)?.email ?? '—'}) — mudou lá, muda aqui.` : 'A lista mostra os donos do sistema. Sem conta, o nome fica só aqui.'}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Participação no lucro"><PercentInput value={f.sharePercent} onChange={(v) => setF({ ...f, sharePercent: v })} aria-label="Participação no lucro" /></Field>
          <Field label="Chave Pix"><input className={inputCls} value={f.pixKey} maxLength={120} placeholder="Opcional" onChange={(e) => setF({ ...f, pixKey: e.target.value })} /></Field>
        </div>
        {outros.length > 0 && (
          <div className="rounded-lg bg-field px-3 py-2 text-xs text-muted space-y-1">
            <p>Os outros sócios somam <b className="text-ink tnum">{ocupado.toLocaleString('pt-BR')}%</b>{outros.length <= 4 && ` (${outros.map((p) => `${p.name} ${p.sharePercent.toLocaleString('pt-BR')}%`).join(', ')})`}.</p>
            <p className="flex items-center justify-between gap-2 flex-wrap">
              <span className={total === 100 ? 'text-ok' : 'text-warn-ink'}>Com este, o total fica em <b className="tnum">{total.toLocaleString('pt-BR')}%</b>{total === 100 ? ' ✓' : total > 100 ? ' — passa de 100%' : ' — falta para 100%'}</span>
              {f.isActive && f.sharePercent !== falta && falta > 0 && <button type="button" className="font-semibold text-accent-ink hover:underline" onClick={() => setF({ ...f, sharePercent: falta })}>Usar {falta.toLocaleString('pt-BR')}%</button>}
            </p>
          </div>
        )}
        {socio && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Ativo (entra na divisão)</label>}
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button><Button type="submit" loading={w.isPending}>Salvar</Button></div>
      </form>
    </Modal>
  );
}

function FixoModal({ item, folha, cfg, onClose }: { item: Config['recurring'][number] | null; folha: boolean; cfg: Config; onClose: () => void }) {
  const w = useClosingWrite();
  const secoes: FinanceSection[] = folha ? ['payroll', 'prolabore'] : ['tax', 'cost', 'expense'];
  const [f, setF] = useState({
    category: item?.category ?? (folha ? 'folha' : ''), description: item?.description ?? '', amount: item?.amount ?? 0, dayOfMonth: item?.dayOfMonth ?? 5,
    isActive: item?.isActive ?? true, frequency: (item?.frequency ?? 'monthly') as FinanceFrequency, startPeriod: item?.startPeriod ?? mesAtual(),
    endPeriod: item?.endPeriod ?? '', autoPaid: item?.autoPaid ?? false, paymentMethod: item?.paymentMethod ?? '', supplierId: item?.supplierId ?? '', notes: item?.notes ?? '',
  });
  const [temFim, setTemFim] = useState(!!item?.endPeriod);
  const set = (p: Partial<typeof f>) => setF((v) => ({ ...v, ...p }));
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!f.category) return toast.warn('Escolha a categoria');
    if (f.amount <= 0) return toast.warn('Informe o valor');
    if (temFim && f.endPeriod && f.endPeriod < f.startPeriod) return toast.warn('O mês final é antes do início');
    const body = { ...f, endPeriod: temFim ? f.endPeriod || f.startPeriod : null, paymentMethod: f.paymentMethod || null, supplierId: f.supplierId || null, notes: f.notes || null, ...(item && { startPeriod: undefined }) };
    try {
      await w.mutateAsync(item ? { path: `recurring/${item.id}`, method: 'PUT', body } : { path: 'recurring', body });
      toast.ok(item ? 'Atualizado — vale a partir do mês aberto' : 'Cadastrado — entra a partir do mês de início');
      onClose();
    } catch (err) { toast.err(err); }
  }
  const remover = () => {
    if (!item || !confirm('Remover? Sai do mês aberto; meses já lançados não mudam.')) return;
    w.mutateAsync({ path: `recurring/${item.id}`, method: 'DELETE' }).then(onClose, toast.err);
  };
  return (
    <Modal open onClose={onClose} title={item ? 'Editar' : folha ? 'Folha / pró-labore' : 'Custo fixo'} width="max-w-2xl">
      <form onSubmit={salvar} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Categoria"><SelectCategoria cats={cfg.categories} value={f.category} onChange={(category) => set({ category })} sections={secoes} /></Field>
          <Field label={folha ? 'Pessoa / favorecido' : 'Fornecedor'}><SelectFornecedor sups={cfg.suppliers} value={f.supplierId} onChange={(supplierId) => set({ supplierId })} /></Field>
        </div>
        <Field label="Descrição">
          <input className={inputCls} value={f.description} maxLength={160} onChange={(e) => set({ description: e.target.value })} placeholder={folha ? 'Ex.: Ana — suporte; INSS da folha; VR' : 'Ex.: Servidor Oracle, Contador, Parcelamento do Simples'} required autoFocus />
        </Field>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Valor"><MoneyInput value={f.amount} onChange={(v) => set({ amount: v ?? 0 })} aria-label="Valor" /></Field>
          <Field label="Repete">
            <select className={inputCls} value={f.frequency} onChange={(e) => set({ frequency: e.target.value as FinanceFrequency })}>
              {FINANCE_FREQUENCIES.map((x) => <option key={x} value={x}>{FINANCE_FREQUENCY_LABEL[x]}</option>)}
            </select>
          </Field>
          <Field label="Dia do vencimento">
            <select className={inputCls} value={f.dayOfMonth} onChange={(e) => set({ dayOfMonth: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Dia {d}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Começa em">
            {item ? <Fixo><span className="capitalize text-ink">{nomeMes(f.startPeriod)}</span></Fixo> : <MonthPicker block value={f.startPeriod} onChange={(startPeriod) => set({ startPeriod })} />}
          </Field>
          <Field label="Termina">
            <select className={inputCls} value={temFim ? 'sim' : 'nao'} onChange={(e) => { const sim = e.target.value === 'sim'; setTemFim(sim); if (sim && !f.endPeriod) set({ endPeriod: f.startPeriod }); }}>
              <option value="nao">Sem data para acabar</option>
              <option value="sim">Em um mês definido</option>
            </select>
          </Field>
          <Field label="Último mês">
            {temFim ? <MonthPicker block value={f.endPeriod || f.startPeriod} min={f.startPeriod} onChange={(endPeriod) => set({ endPeriod })} /> : <Fixo>—</Fixo>}
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Forma de pagamento"><SelectMetodo value={f.paymentMethod} onChange={(paymentMethod) => set({ paymentMethod })} /></Field>
          <Field label="Baixa">
            <select className={inputCls} value={f.autoPaid ? 'auto' : 'manual'} onChange={(e) => set({ autoPaid: e.target.value === 'auto' })}>
              <option value="manual">Eu dou baixa quando pagar</option>
              <option value="auto">Débito automático / cartão (já entra pago)</option>
            </select>
          </Field>
        </div>
        <p className="-mt-2 text-[11px] text-faint">{f.frequency === 'monthly' ? 'Lança todo mês' : `${FINANCE_FREQUENCY_LABEL[f.frequency]}, contando do mês de início`}, no dia {f.dayOfMonth} (em mês mais curto, no último dia).</p>
        <Field label="Observações"><textarea className={cn(inputCls, 'min-h-[50px]')} value={f.notes} maxLength={1000} placeholder="Opcional" onChange={(e) => set({ notes: e.target.value })} /></Field>
        {item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Ativo (continua lançando)</label>}
        <div className="flex items-center gap-2">
          {item && <Button type="button" variant="ghost" className="text-danger" icon={<Trash2 size={14} />} onClick={remover}>Remover</Button>}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={w.isPending}>Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}

function ImpostoModal({ item, cfg, onClose }: { item: Config['taxRules'][number] | null; cfg: Config; onClose: () => void }) {
  const w = useClosingWrite();
  const [f, setF] = useState({ name: item?.name ?? '', categoryId: item?.categoryId ?? 'das', percent: item?.percent ?? 0, base: (item?.base ?? 'all') as FinanceTaxBase, dueDay: item?.dueDay ?? 20, isActive: item?.isActive ?? true, startPeriod: item?.startPeriod ?? mesAtual() });
  const set = (p: Partial<typeof f>) => setF((v) => ({ ...v, ...p }));
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (f.percent <= 0) return toast.warn('Informe o percentual');
    try {
      await w.mutateAsync(item ? { path: `tax-rules/${item.id}`, method: 'PUT', body: { ...f, startPeriod: undefined } } : { path: 'tax-rules', body: f });
      toast.ok('Imposto salvo — o mês aberto já recalcula');
      onClose();
    } catch (err) { toast.err(err); }
  }
  const remover = () => {
    if (!item || !confirm('Remover este imposto? Sai dos meses abertos o que ainda não foi pago; o que já foi pago ou fechado fica.')) return;
    w.mutateAsync({ path: `tax-rules/${item.id}`, method: 'DELETE' }).then(onClose, toast.err);
  };
  return (
    <Modal open onClose={onClose} title={item ? 'Editar imposto' : 'Imposto automático'} width="max-w-lg">
      <form onSubmit={salvar} className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Nome"><input className={inputCls} value={f.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Simples Nacional, ISS" required autoFocus /></Field>
          <Field label="Categoria"><SelectCategoria cats={cfg.categories} value={f.categoryId} onChange={(categoryId) => set({ categoryId })} sections={['tax']} /></Field>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Alíquota"><PercentInput value={f.percent} onChange={(percent) => set({ percent })} aria-label="Alíquota" /></Field>
          <Field label="Sobre">
            <select className={inputCls} value={f.base} onChange={(e) => set({ base: e.target.value as FinanceTaxBase })}>
              {FINANCE_TAX_BASES.map((b) => <option key={b} value={b}>{FINANCE_TAX_BASE_LABEL[b]}</option>)}
            </select>
          </Field>
          <Field label="Vence no mês seguinte">
            <select className={inputCls} value={f.dueDay} onChange={(e) => set({ dueDay: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Dia {d}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Vale a partir de">{item ? <Fixo><span className="capitalize text-ink">{nomeMes(f.startPeriod)}</span></Fixo> : <MonthPicker block value={f.startPeriod} onChange={(startPeriod) => set({ startPeriod })} />}</Field>
        </div>
        <p className="-mt-1 text-[11px] text-faint">No Simples Nacional, use a alíquota efetiva que vem no DAS.</p>
        {f.percent > 0 && <p className="text-xs rounded-lg bg-field text-muted px-3 py-2">Exemplo: entrou {brl(10000)} em outubro → lança {brl((10000 * f.percent) / 100)} em outubro, vencendo dia {f.dueDay}/11. Se a guia vier diferente, corrija o valor no lançamento.</p>}
        {item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Ligado</label>}
        <div className="flex items-center gap-2">
          {item && <Button type="button" variant="ghost" className="text-danger" icon={<Trash2 size={14} />} onClick={remover}>Remover</Button>}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={w.isPending}>Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}

function CategoriaModal({ item, onClose }: { item: Config['categories'][number] | null; onClose: () => void }) {
  const w = useClosingWrite();
  const [f, setF] = useState({ name: item?.name ?? '', section: (item?.section ?? 'expense') as FinanceSection, isActive: item?.isActive ?? true });
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await w.mutateAsync(item ? { path: `categories/${item.id}`, method: 'PUT', body: f } : { path: 'categories', body: f });
      onClose();
    } catch (err) { toast.err(err); }
  }
  const remover = () => {
    if (!item || !confirm('Excluir esta categoria? Se já tiver lançamentos, ela só é desativada (o histórico continua com o nome).')) return;
    w.mutateAsync({ path: `categories/${item.id}`, method: 'DELETE' }).then(onClose, toast.err);
  };
  return (
    <Modal open onClose={onClose} title={item ? 'Editar categoria' : 'Nova categoria'} width="max-w-md">
      <form onSubmit={salvar} className="space-y-3">
        <Field label="Nome"><input className={inputCls} value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        <Field label="Grupo no fechamento" hint={item?.system ? 'Categoria de fábrica: o grupo não muda.' : FINANCE_SECTION_HINT[f.section]}>
          <select className={inputCls} value={f.section} disabled={item?.system} onChange={(e) => setF({ ...f, section: e.target.value as FinanceSection })}>
            {FINANCE_SECTIONS.map((x) => <option key={x} value={x}>{FINANCE_SECTION_LABEL[x]}</option>)}
          </select>
        </Field>
        {item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Ativa (aparece para lançar)</label>}
        <div className="flex items-center gap-2">
          {item && !item.system && <Button type="button" variant="ghost" className="text-danger" icon={<Trash2 size={14} />} onClick={remover}>Excluir</Button>}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={w.isPending}>Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}
