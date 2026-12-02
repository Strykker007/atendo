'use client';
import { useEffect, useMemo, useState } from 'react';
import { Plus, Building2, Eye, Power, Pencil, Store, Layers, Search, X, SlidersHorizontal, Download, QrCode, ListChecks } from 'lucide-react';
import { TenantTemplatesDialog } from '@/components/settings/TenantTemplatesDialog';
import { CompaniesSection, CompanyBillingDialog } from '@/components/settings/CompaniesSection';
import { PlanOverrideDialog } from '@/components/billing/PlanOverrideDialog';
import { ActivationDialog } from '@/components/billing/ActivationDialog';
import { cn } from '@/lib/utils';
import { PageHeader, PageShell } from '@/components/ui/Page';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { toast } from '@/components/ui/Toast';
import { useBrand } from '@/lib/brand-context';
import { impersonation, reloadInto } from '@/lib/api';
import { useTenants, useTenantsLive, useUpdateTenant, useSetTenantActive, useImpersonate, usePlans, useMe, type TenantRow, type TenantLive, type TenantLiveNumber } from '@/lib/hooks';
import { STATUS, Vencimento, brl, fmtDoc, mensalidade, mudarAcesso, planoLabel } from './clientes-utils';
import { BulkTenantsDialog, CreateTenantModal, EditTenantModal } from './TenantDialogs';

/** CSV da lista filtrada (`;` e vírgula decimal: abre direto no Excel em pt-BR). */
function exportarClientes(rows: TenantRow[], liveDe: Map<string, TenantLive>) {
  const cel = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const head = ['Cliente', 'Razão social', 'CPF/CNPJ', 'Admin', 'Plano', 'Mensalidade', 'Assinatura', 'Vencimento', 'Cliente desde', 'Situação', 'Números', 'Usuários', 'Conversas', 'Último acesso'];
  const linhas = rows.map((t) => {
    const s = t.subscription;
    const l = liveDe.get(t.id);
    return [
      t.name, t.legalName ?? '', fmtDoc(t.document), t.users[0]?.email ?? '', s?.plan.name ?? 'Sem plano', s ? mensalidade(s).toFixed(2).replace('.', ',') : '',
      s ? STATUS[s.status]?.[0] ?? s.status : '', s && !(s.plan.isFree && !s.plan.durationDays) ? dia(s.currentPeriodEnd) : '', dia(t.createdAt), t.isActive ? 'Ativo' : 'Desativado',
      String(t._count.numbers), String(t._count.users), String(t._count.conversations), l?.onlineUsers ? 'online' : l?.lastActivityAt ? dia(l.lastActivityAt) : '',
    ];
  });
  const blob = new Blob(['\ufeff' + [head, ...linhas].map((r) => r.map(cel).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `clientes-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Busca sem acento e sem caixa ("farmacia" acha "Farmácia"). */
const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const diasAteVencer = (t: TenantRow) => {
  const s = t.subscription;
  if (!s || (s.plan.isFree && !s.plan.durationDays)) return null; // não vence
  return Math.ceil((new Date(s.currentPeriodEnd).getTime() - Date.now()) / 86_400_000);
};

type Filtros = {
  busca: string; plano: string; status: string; vencimento: '' | 'vencido' | '7dias' | '30dias'; situacao: '' | 'ativos' | 'desativados';
  /** painel aberto agora / visto nas últimas 24 h / sem acesso há 7+ dias / nunca acessou */
  presenca: '' | 'online' | 'hoje' | 'inativo7' | 'nunca';
  /** saúde dos números ativos do cliente */
  conexao: '' | 'ok' | 'problema' | 'sem_receber' | 'sem_numero' | 'meta' | 'qr';
  ordem: 'nome' | 'recentes' | 'vencimento' | 'conversas' | 'atividade';
};

const FILTROS_VAZIOS: Filtros = { busca: '', plano: '', status: '', vencimento: '', situacao: '', presenca: '', conexao: '', ordem: 'nome' };

const DIA_MS = 86_400_000;

/** número ativo com problema: fora de "conectado" ou conectado sem receber (receive-stall) */
const comProblema = (n: TenantLiveNumber) => n.isActive && (n.status !== 'connected' || !!n.receiveStalledAt);

/** Presença e conexão vêm do monitor (`/monitor/tenants`): sem a leitura ainda, o filtro não esconde ninguém. */
function casaAoVivo(live: TenantLive | undefined, f: Filtros) {
  if (!f.presenca && !f.conexao) return true;
  if (!live) return false;
  const visto = live.lastActivityAt ? Date.now() - new Date(live.lastActivityAt).getTime() : null;
  if (f.presenca === 'online' && live.onlineUsers === 0) return false;
  if (f.presenca === 'hoje' && !(live.onlineUsers > 0 || (visto !== null && visto <= DIA_MS))) return false;
  if (f.presenca === 'inativo7' && (live.onlineUsers > 0 || visto === null || visto < 7 * DIA_MS)) return false;
  if (f.presenca === 'nunca' && (live.onlineUsers > 0 || live.lastActivityAt)) return false;
  const ativos = live.numbers.filter((n) => n.isActive);
  if (f.conexao === 'ok' && (!ativos.length || ativos.some(comProblema))) return false;
  if (f.conexao === 'problema' && !ativos.some(comProblema)) return false;
  if (f.conexao === 'sem_receber' && !ativos.some((n) => n.status === 'connected' && n.receiveStalledAt)) return false;
  if (f.conexao === 'sem_numero' && ativos.length) return false;
  if ((f.conexao === 'meta' || f.conexao === 'qr') && !ativos.some((n) => n.provider === (f.conexao === 'meta' ? 'meta' : 'evolution'))) return false;
  return true;
}

/** Filtro da listagem (no navegador: a lista inteira já vem numa chamada só). */
function filtrarClientes(rows: TenantRow[], f: Filtros, liveDe: Map<string, TenantLive>) {
  const q = norm(f.busca.trim());
  const qDigitos = f.busca.replace(/\D/g, '');
  const out = rows.filter((t) => {
    if (q) {
      const texto = norm([t.name, t.slug, t.legalName, t.users[0]?.email, t.users[0]?.name, ...t.companies.map((c) => c.name)].filter(Boolean).join(' '));
      // CNPJ/CPF digitado com ou sem pontuação
      const doc = qDigitos.length >= 3 && !!t.document?.includes(qDigitos);
      if (!texto.includes(q) && !doc) return false;
    }
    if (f.plano && (f.plano === 'sem' ? !!t.subscription : t.subscription?.plan.id !== f.plano)) return false;
    if (f.status && (t.subscription?.status ?? '') !== f.status) return false;
    if (f.situacao && t.isActive !== (f.situacao === 'ativos')) return false;
    if (!casaAoVivo(liveDe.get(t.id), f)) return false;
    if (f.vencimento) {
      const d = diasAteVencer(t);
      if (d === null) return false;
      if (f.vencimento === 'vencido' ? d >= 0 : d < 0 || d > (f.vencimento === '7dias' ? 7 : 30)) return false;
    }
    return true;
  });
  const vence = (t: TenantRow) => diasAteVencer(t) ?? Number.POSITIVE_INFINITY;
  // online primeiro, depois o visto há menos tempo; nunca acessou no fim
  const atividade = (t: TenantRow) => { const l = liveDe.get(t.id); return l?.onlineUsers ? Number.POSITIVE_INFINITY : l?.lastActivityAt ? new Date(l.lastActivityAt).getTime() : 0; };
  return out.sort((a, b) =>
    f.ordem === 'recentes' ? b.createdAt.localeCompare(a.createdAt)
    : f.ordem === 'vencimento' ? vence(a) - vence(b)
    : f.ordem === 'conversas' ? b._count.conversations - a._count.conversations
    : f.ordem === 'atividade' ? atividade(b) - atividade(a)
    : a.name.localeCompare(b.name, 'pt-BR'));
}

const selCls = 'rounded-lg bg-field px-2 h-9 text-[13px] text-ink';

/** Gestão de clientes pelo dono: criar, plano/status, entrar como. */
/** "há 5 min", "há 3 h", "há 2 dias" — atividade no painel. */
const haQuanto = (iso: string) => {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.floor(min / 60)} h`;
  const d = Math.floor(min / (24 * 60));
  return `há ${d} dia${d === 1 ? '' : 's'}`;
};

/** Online = alguém do cliente com o painel aberto agora (socket conectado). Senão, a última atividade. */
function Presenca({ live }: { live?: TenantLive }) {
  if (!live) return <span className="text-faint text-[12px]">—</span>;
  if (live.onlineUsers > 0) return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ok whitespace-nowrap" title="Painel aberto agora">
      <span className="relative flex size-2"><span className="absolute inline-flex size-full rounded-full bg-ok opacity-60 animate-ping" /><span className="relative inline-flex size-2 rounded-full bg-ok" /></span>
      Online · {live.onlineUsers}
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted whitespace-nowrap" title={live.lastActivityAt ? new Date(live.lastActivityAt).toLocaleString('pt-BR') : undefined}>
      <span className="size-2 rounded-full bg-line" />
      {live.lastActivityAt ? `Visto ${haQuanto(live.lastActivityAt)}` : 'Nunca acessou'}
    </span>
  );
}

/** Saúde do número: [rótulo, classe do ponto, classe do texto]. "Sem receber" = conectado mas nada volta (receive-stall). */
function saudeNumero(n: TenantLiveNumber): [string, string, string] {
  if (!n.isActive) return ['Desativado', 'bg-line', 'text-faint'];
  if (n.status === 'connected') return n.receiveStalledAt ? ['Sem receber', 'bg-warn', 'text-warn-ink'] : ['Conectado', 'bg-ok', 'text-ok'];
  if (n.status === 'pending_qr') return ['QR pendente', 'bg-warn', 'text-warn-ink'];
  if (n.status === 'error') return ['Erro', 'bg-danger', 'text-danger-ink'];
  return ['Desconectado', 'bg-danger', 'text-danger-ink'];
}

function NumerosDoCliente({ live, total }: { live?: TenantLive; total: number }) {
  if (!live || live.numbers.length === 0) return <span className="text-faint text-[12px] tnum">{total || '—'}</span>;
  return (
    <ul className="space-y-0.5 min-w-[11rem]">
      {live.numbers.map((n) => {
        const [rotulo, ponto, texto] = saudeNumero(n);
        return (
          <li key={n.id} className="flex items-center gap-1.5 text-[11.5px]" title={`${n.phone} · ${n.provider === 'meta' ? 'API oficial' : 'QR Code'} · status desde ${new Date(n.updatedAt).toLocaleString('pt-BR')}`}>
            <span className={cn('size-2 rounded-full shrink-0', ponto)} />
            <span className="truncate max-w-[8rem] text-ink">{n.label}</span>
            <span className={cn('ml-auto shrink-0 font-medium', texto)}>{rotulo}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function ClientesPage() {
  const { brandName } = useBrand();
  const me = useMe();
  const tenants = useTenants();
  const live = useTenantsLive(!!me.data?.systemOwner);
  const liveDe = useMemo(() => new Map((live.data ?? []).map((l) => [l.tenantId, l])), [live.data]);
  const resumo = useMemo(() => {
    const l = live.data ?? [];
    const nums = l.flatMap((x) => x.numbers).filter((n) => n.isActive);
    return { online: l.filter((x) => x.onlineUsers > 0).length, conectados: nums.filter((n) => n.status === 'connected' && !n.receiveStalledAt).length, problema: nums.filter((n) => n.status !== 'connected' || n.receiveStalledAt).length, total: nums.length };
  }, [live.data]);
  const plans = usePlans();
  const update = useUpdateTenant();
  const impersonate = useImpersonate();
  const [creating, setCreating] = useState(false);
  const [modelos, setModelos] = useState(false);
  const [editando, setEditando] = useState<TenantRow | null>(null);
  // empresas/unidades do cliente, direto daqui (sem "Entrar como")
  const [empresasDe, setEmpresasDe] = useState<TenantRow | null>(null);
  // plano de uma empresa, aberto direto da coluna Plano
  const [planoEmpresa, setPlanoEmpresa] = useState<{ tenant: TenantRow; company: TenantRow['companies'][number] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // valor/limites/vigência negociados para um cliente (docs/05-planos-e-cobranca.md#personalização-por-cliente)
  const [personalizando, setPersonalizando] = useState<TenantRow | null>(null);
  // instalação + 1ª mensalidade num Pix (docs/05-planos-e-cobranca.md#cobrança-de-ativação)
  const [ativando, setAtivando] = useState<string | null>(null);
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VAZIOS);
  const set = (p: Partial<Filtros>) => setFiltros((f) => ({ ...f, ...p }));
  // o Financeiro abre um cliente daqui com `?busca=Nome` (lido só no navegador: evita o Suspense do useSearchParams)
  useEffect(() => {
    const busca = new URLSearchParams(window.location.search).get('busca');
    if (busca) setFiltros((f) => ({ ...f, busca }));
  }, []);
  const lista = useMemo(() => filtrarClientes(tenants.data ?? [], filtros, liveDe), [tenants.data, filtros, liveDe]);
  const filtrando = JSON.stringify({ ...filtros, ordem: 'nome' }) !== JSON.stringify(FILTROS_VAZIOS);
  const acesso = useSetTenantActive();
  // seleção para alterar em massa (BulkTenantsDialog)
  const [marcados, setMarcados] = useState<string[]>([]);
  const [emMassa, setEmMassa] = useState(false);
  // trocar de filtro limpa a seleção: alterar em massa o que saiu da tela seria mexer no escuro
  useEffect(() => { setMarcados([]); }, [filtros]);
  const marcar = (id: string) => setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const todosMarcados = lista.length > 0 && lista.every((t) => marcados.includes(t.id));
  const selecionados = useMemo(() => (tenants.data ?? []).filter((t) => marcados.includes(t.id)), [tenants.data, marcados]);
  if (me.data && !me.data.systemOwner) return <PageShell><p className="text-sm text-muted">Área restrita ao dono do sistema.</p></PageShell>;

  async function enter(t: TenantRow) {
    setBusy(t.id);
    try {
      await impersonate.mutateAsync(t.id);
      impersonation.set({ tenantId: t.id, name: t.name });
      await reloadInto('/conversas');
    } catch (err) { toast.err(err); setBusy(null); }
  }
  async function patch(t: TenantRow, body: { name?: string; isActive?: boolean; planId?: string; subscriptionStatus?: string }) {
    setBusy(t.id);
    try { await update.mutateAsync({ ...body, id: t.id }); toast.ok('Cliente atualizado'); } catch (err) { toast.err(err); } finally { setBusy(null); }
  }

  return (
    // largura total: a tabela tem muitas colunas e as ações ficavam escondidas atrás do scroll
    <PageShell width="max-w-none">
      <PageHeader title="Clientes" subtitle={`Todos os clientes do ${brandName}. Entre em qualquer um para ver o sistema como o admin dele.`} action={<div className="flex gap-2"><Button variant="ghost" icon={<Layers size={16} />} onClick={() => setModelos(true)}>Modelos de perfil</Button><Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>Novo cliente</Button></div>} />
      {tenants.isLoading && <SkeletonRows rows={3} />}
      {tenants.data && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <label className="flex items-center gap-1.5 rounded-lg bg-field px-2.5 h-9 flex-1 min-w-[14rem]">
            <Search size={14} className="text-faint shrink-0" />
            <input value={filtros.busca} onChange={(e) => set({ busca: e.target.value })} placeholder="Buscar por nome, razão social, CNPJ, e-mail do admin ou empresa…" className="bg-transparent text-[13px] w-full focus:outline-none" autoFocus />
            {filtros.busca && <button onClick={() => set({ busca: '' })} title="Limpar busca" className="text-faint hover:text-ink"><X size={14} /></button>}
          </label>
          <select value={filtros.plano} onChange={(e) => set({ plano: e.target.value })} className={selCls} aria-label="Plano">
            <option value="">Todos os planos</option>
            {plans.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="sem">Sem plano</option>
          </select>
          <select value={filtros.status} onChange={(e) => set({ status: e.target.value })} className={selCls} aria-label="Assinatura">
            <option value="">Toda assinatura</option>
            {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select value={filtros.vencimento} onChange={(e) => set({ vencimento: e.target.value as Filtros['vencimento'] })} className={selCls} aria-label="Vencimento">
            <option value="">Qualquer vencimento</option>
            <option value="vencido">Vencidos</option>
            <option value="7dias">Vencem em 7 dias</option>
            <option value="30dias">Vencem em 30 dias</option>
          </select>
          <select value={filtros.situacao} onChange={(e) => set({ situacao: e.target.value as Filtros['situacao'] })} className={selCls} aria-label="Situação">
            <option value="">Ativos e desativados</option>
            <option value="ativos">Só ativos</option>
            <option value="desativados">Só desativados</option>
          </select>
          <select value={filtros.presenca} onChange={(e) => set({ presenca: e.target.value as Filtros['presenca'] })} className={selCls} aria-label="Presença">
            <option value="">Qualquer presença</option>
            <option value="online">Online agora</option>
            <option value="hoje">Acessou nas últimas 24 h</option>
            <option value="inativo7">Sem acesso há 7+ dias</option>
            <option value="nunca">Nunca acessou</option>
          </select>
          <select value={filtros.conexao} onChange={(e) => set({ conexao: e.target.value as Filtros['conexao'] })} className={selCls} aria-label="Conexão dos números">
            <option value="">Qualquer conexão</option>
            <option value="ok">Todos os números conectados</option>
            <option value="problema">Algum número com problema</option>
            <option value="sem_receber">Conectado sem receber</option>
            <option value="sem_numero">Sem número ativo</option>
            <option value="meta">Com API oficial (Meta)</option>
            <option value="qr">Com QR Code</option>
          </select>
          <select value={filtros.ordem} onChange={(e) => set({ ordem: e.target.value as Filtros['ordem'] })} className={selCls} aria-label="Ordenar">
            <option value="nome">Ordem: nome</option>
            <option value="recentes">Ordem: mais recentes</option>
            <option value="vencimento">Ordem: vencimento</option>
            <option value="conversas">Ordem: mais conversas</option>
            <option value="atividade">Ordem: atividade recente</option>
          </select>
          <span className="text-[12px] text-muted tnum ml-auto">{lista.length === tenants.data.length ? `${lista.length} clientes` : `${lista.length} de ${tenants.data.length} clientes`}</span>
          {filtrando && <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => setFiltros({ ...FILTROS_VAZIOS, ordem: filtros.ordem })}>Limpar filtros</Button>}
          <Button size="sm" variant="ghost" icon={<Download size={13} />} disabled={!lista.length} onClick={() => exportarClientes(lista, liveDe)} title="Exporta a lista como está filtrada">Exportar CSV</Button>
        </div>
      )}
      {live.data && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-[12.5px] text-muted">
          {/* os números do resumo são atalhos para o filtro correspondente */}
          <button type="button" onClick={() => set({ presenca: 'online' })} className="inline-flex items-center gap-1.5 hover:text-ink" title="Filtrar os online"><span className="size-2 rounded-full bg-ok" /><b className="text-ink tnum">{resumo.online}</b> cliente{resumo.online === 1 ? '' : 's'} online agora</button>
          <span><b className="text-ink tnum">{resumo.conectados}</b> de <span className="tnum">{resumo.total}</span> números conectados</span>
          {resumo.problema > 0 && <button type="button" onClick={() => set({ conexao: 'problema' })} className="text-danger-ink font-medium hover:underline" title="Filtrar os clientes com número com problema"><span className="tnum">{resumo.problema}</span> com problema (desconectado, QR pendente, erro ou sem receber)</button>}
          <span className="ml-auto text-[11px] text-faint">ao vivo</span>
        </div>
      )}
      {marcados.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3 rounded-xl border border-accent bg-accent-soft px-3 py-2 text-[13px] text-accent-ink">
          <ListChecks size={15} />
          <b className="tnum">{marcados.length}</b> cliente{marcados.length === 1 ? '' : 's'} selecionado{marcados.length === 1 ? '' : 's'}
          <Button size="sm" className="ml-auto" onClick={() => setEmMassa(true)}>Alterar em massa</Button>
          <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => setMarcados([])}>Limpar seleção</Button>
        </div>
      )}
      {tenants.data && (
        <div className="rounded-2xl bg-panel border border-line overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-field text-left text-xs text-muted uppercase tracking-wide"><tr><th className="pl-4 pr-1 py-2.5 w-8"><input type="checkbox" aria-label="Selecionar todos os clientes da lista" checked={todosMarcados} onChange={() => setMarcados(todosMarcados ? [] : lista.map((t) => t.id))} className="accent-accent" /></th><th className="px-3 py-2.5">Cliente</th><th className="px-3 py-2.5">Atividade</th><th className="px-3 py-2.5">Admin</th><th className="px-3 py-2.5">Plano</th><th className="px-3 py-2.5">Assinatura</th><th className="px-3 py-2.5">Vencimento</th><th className="px-3 py-2.5">Números</th><th className="px-3 py-2.5 text-right">Usuários</th><th className="px-3 py-2.5 text-right">Conversas</th><th className="px-3 py-2.5 sticky right-0 bg-field text-right">Ações</th></tr></thead>
            <tbody className="divide-y divide-line">
              {lista.length === 0 && <tr><td colSpan={11}className="px-4 py-8 text-center text-sm text-muted">Nenhum cliente com esses filtros.</td></tr>}
              {lista.map((t) => {
                const st = STATUS[t.subscription?.status ?? ''] ?? ['—', 'bg-field text-muted'];
                return (
                  // desativado fica apagado, menos as ações (fixas à direita: opacidade nelas deixaria vazar o que rola por baixo)
                  <tr key={t.id} className={cn(!t.isActive && '[&>td:not(:last-child)]:opacity-50', marcados.includes(t.id) && 'bg-accent-soft/40')}>
                    <td className="pl-4 pr-1 py-2.5"><input type="checkbox" aria-label={`Selecionar ${t.name}`} checked={marcados.includes(t.id)} onChange={() => marcar(t.id)} className="accent-accent" /></td>
                    <td className="px-3 py-2.5"><div className="font-medium text-ink flex items-center gap-2"><Building2 size={14} className="text-faint" />{t.name}</div><div className="text-[11px] text-faint">{t.slug} · desde {new Date(t.createdAt).toLocaleDateString('pt-BR')}{t.partner && <span className="ml-1 text-accent-ink" title="VogoPartner que cuida deste cliente">· parceiro {t.partner.name}</span>}</div>{(t.legalName || t.document) && <div className="text-[11px] text-muted truncate max-w-[16rem]">{[t.legalName, fmtDoc(t.document)].filter(Boolean).join(' · ')}</div>}</td>
                    <td className="px-3 py-2.5"><Presenca live={liveDe.get(t.id)} /></td>
                    <td className="px-3 py-2.5 text-muted"><div className="truncate max-w-[13rem]" title={t.users[0]?.email}>{t.users[0]?.email ?? '—'}</div></td>
                    <td className="px-3 py-2.5">
                      {t.companies.length > 0 && <div className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-0.5">Plano do grupo{t.subscription && t.subscription.units > 1 ? ` × ${t.subscription.units}` : ''}</div>}
                      <select value={t.subscription?.plan.id ?? ''} disabled={busy === t.id} onChange={(e) => patch(t, { planId: e.target.value })} className="rounded-md border border-line bg-panel text-ink text-xs px-2 py-1">
                        {!t.subscription && <option value="">Sem plano</option>}
                        {plans.data?.map((p) => <option key={p.id} value={p.id}>{planoLabel(p)}</option>)}
                      </select>
                      {t.subscription && (() => {
                        const o = personalizacao(t);
                        return (
                          <button onClick={() => setPersonalizando(t)} className={cn('mt-0.5 flex items-center gap-1 text-[10px] font-semibold rounded px-1 -mx-1 hover:bg-field', o ? 'text-accent-ink' : 'text-faint')} title="Valor, limites e vigência só para este cliente">
                            <SlidersHorizontal size={10} />
                            {o ? `Personalizado${o.priceMonth != null ? ` · ${brl(Number(o.priceMonth))}` : ''}${o.expiresAt ? ` até ${new Date(o.expiresAt).toLocaleDateString('pt-BR')}` : ''}` : 'Personalizar'}
                          </button>
                        );
                      })()}
                      {t.subscription?.plan.isFree && (
                        <div className="text-[10px] font-semibold text-ok mt-0.5">
                          Gratuito{t.subscription.plan.durationDays ? ` até ${new Date(t.subscription.currentPeriodEnd).toLocaleDateString('pt-BR')}` : ' permanente'}
                        </div>
                      )}
                      {/* com empresas, o plano do grupo não diz tudo: cada uma aparece com o seu e abre o plano dela */}
                      {t.companies.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 max-w-[14rem]">
                          {t.companies.map((c) => (
                            <li key={c.id}>
                              <button onClick={() => setPlanoEmpresa({ tenant: t, company: c })} className="w-full flex items-baseline gap-1 text-left text-[11px] rounded px-1 -mx-1 hover:bg-field" title={`Plano e cobrança de ${c.name}`}>
                                <span className="truncate text-muted">{c.name}</span>
                                <span className={cn('ml-auto shrink-0 font-medium', planoDaEmpresa(c)[1])}>{planoDaEmpresa(c)[0]}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <select value={t.subscription?.status ?? ''} disabled={busy === t.id || !t.subscription} onChange={(e) => patch(t, { subscriptionStatus: e.target.value })} className={cn('rounded-full text-xs px-2 py-0.5 border-0', st[1])}>
                        {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                      {t.subscription?.awaitingActivation && (
                        <button type="button" onClick={() => setAtivando(t.id)} className="block mt-0.5 text-[11px] rounded-full px-2 py-0.5 bg-warn-soft text-warn-ink hover:underline" title="Pix de ativação em aberto: configura, mas não envia">Aguardando ativação</button>
                      )}
                      {/* o que ele paga hoje; em teste, o que passa a pagar quando converter */}
                      {t.subscription && !t.subscription.plan.isFree && (
                        <div className="text-[11px] tnum text-muted mt-0.5" title={t.subscription.status === 'trialing' ? 'Mensalidade quando sair do teste' : 'Mensalidade atual'}>
                          {brl(mensalidade(t.subscription))}/mês{t.subscription.status === 'trialing' && <span className="text-faint"> ao converter</span>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{t.subscription ? <Vencimento sub={t.subscription} /> : <span className="text-faint">—</span>}</td>
                    <td className="px-3 py-2.5"><NumerosDoCliente live={liveDe.get(t.id)} total={t._count.numbers} /></td>
                    <td className="px-3 py-2.5 text-right tnum">{t._count.users}</td>
                    <td className="px-3 py-2.5 text-right tnum">{t._count.conversations}</td>
                    {/* ações fixas à direita: com a tabela larga, nunca precisam de scroll; as secundárias só com ícone (nome no title) */}
                    <td className="px-3 py-2.5 text-right whitespace-nowrap sticky right-0 bg-panel shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">
                      <div className="inline-flex items-center gap-0.5">
                        <Button size="icon" variant="ghost" icon={<Pencil size={14} />} onClick={() => setEditando(t)} title="Editar dados do cliente" aria-label="Editar" />
                        <Button size="icon" variant="ghost" icon={<QrCode size={14} />} onClick={() => setAtivando(t.id)} title="Ativação: instalação + 1ª mensalidade por Pix" aria-label="Ativação" />
                        <Button size="icon" variant="ghost" icon={<Store size={14} />} onClick={() => setEmpresasDe(t)} title="Empresas e unidades do cliente" aria-label="Empresas" />
                        <Button size="icon" variant="ghost" className={t.isActive ? 'hover:text-danger-ink' : 'text-ok'} icon={<Power size={14} />} onClick={() => { setBusy(t.id); void mudarAcesso(t, !t.isActive, acesso).finally(() => setBusy(null)); }} loading={busy === t.id && acesso.isPending} title={t.isActive ? 'Desativar cliente' : 'Ativar cliente'} aria-label={t.isActive ? 'Desativar' : 'Ativar'} />
                        <Button size="sm" className="ml-1" icon={<Eye size={13} />} onClick={() => enter(t)} loading={busy === t.id && impersonate.isPending} loadingText="Entrando…" title="Entrar como o admin deste cliente">Entrar</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <CreateTenantModal open={creating} onClose={() => setCreating(false)} onCriado={setAtivando} />
      {ativando && <ActivationDialog tenantId={ativando} onClose={() => setAtivando(null)} />}
      {editando && <EditTenantModal tenant={editando} onClose={() => setEditando(null)} />}
      {emMassa && <BulkTenantsDialog tenants={selecionados} onClose={() => setEmMassa(false)} onDone={() => { setEmMassa(false); setMarcados([]); }} />}
      <Modal open={!!empresasDe} onClose={() => setEmpresasDe(null)} title={`Empresas — ${empresasDe?.name ?? ''}`} width="max-w-2xl">
        {empresasDe && <CompaniesSection tenantId={empresasDe.id} />}
      </Modal>
      <TenantTemplatesDialog open={modelos} onClose={() => setModelos(false)} />
      {personalizando && <PlanOverrideDialog tenantId={personalizando.id} tenantName={personalizando.name} onClose={() => setPersonalizando(null)} />}
      {planoEmpresa && <CompanyBillingDialog tenantId={planoEmpresa.tenant.id} company={planoEmpresa.company} groupPlan={planoEmpresa.tenant.subscription?.plan.name} onClose={() => setPlanoEmpresa(null)} />}
    </PageShell>
  );
}

/** Personalização do plano que vale agora (mesma regra da API: só no plano em que foi feita e antes da data). */
function personalizacao(t: TenantRow) {
  const o = t.planOverride;
  if (!o || !t.subscription || o.planId !== t.subscription.plan.id) return null;
  return !o.expiresAt || new Date(o.expiresAt) > new Date() ? o : null;
}

/** Rótulo curto do plano de uma empresa na coluna Plano: [texto, classe]. */
function planoDaEmpresa(c: TenantRow['companies'][number]): [string, string] {
  if (!c.isActive) return ['inativa', 'text-faint'];
  if (c.billingType === 'CONSOLIDATED_GROUP') return ['do grupo', 'text-faint'];
  if (!c.subscription) return ['escolher plano', 'text-warn-ink'];
  return [c.subscription.plan.name, 'text-ink'];
}
