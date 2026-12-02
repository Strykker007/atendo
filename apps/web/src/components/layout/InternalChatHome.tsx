'use client';
import { useState } from 'react';
import { Check, Headset, Plus, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useCreateInternalChat, useInternalUsers, useMe, useOpenStaffChat, useOpenSupportChat, useSupportChats, useSupportCounts, useStaffUsers, useSupportTenants, useSupportTicketAction, type InternalChat, type SupportTicket, type SupportView } from '@/lib/hooks';
import { hora, iniciais, outroDaDireta } from './internal-chat-utils';

/**
 * Dono do sistema: a fila de suporte (docs/chat-interno.md#fila-de-suporte). O canal de cada
 * cliente nunca some, então a lista não pode ser "todos os canais": as abas mostram só o que
 * pede ação — **Fila** (ninguém assumiu, na ordem de chegada), **Meus** (comigo), **Ativos**
 * (fila + em andamento de qualquer um do suporte) e **Encerrados** (7 dias). **Clientes** puxa
 * conversa com quem ainda não escreveu.
 */
type OwnerTab = Exclude<SupportView, 'all'> | 'clientes';

export function OwnerHome({ staff, onOpen }: { staff: InternalChat[]; onOpen: (id: string) => void }) {
  const [modo, setModo] = useState<'clientes' | 'equipe'>('clientes');
  const [aba, setAba] = useState<OwnerTab>('queue');
  const [busca, setBusca] = useState('');
  const counts = useSupportCounts();
  const lista = useSupportChats(aba === 'clientes' ? 'all' : aba, aba !== 'clientes');
  const tenants = useSupportTenants(aba === 'clientes');
  const abrir = useOpenSupportChat();
  const termo = busca.trim().toLowerCase();
  const clientes = (tenants.data ?? []).filter((t) => !termo || t.name.toLowerCase().includes(termo));
  const chats = lista.data ?? [];

  async function falarCom(tenantId: string) {
    try { const c = await abrir.mutateAsync(tenantId); onOpen(c.id); } catch (err) { toast.err(err); }
  }

  const ABAS: [OwnerTab, string, number | undefined][] = [
    ['queue', 'Fila', counts.data?.queue],
    ['mine', 'Meus', counts.data?.mine],
    ['active', 'Ativos', counts.data?.active],
    ['resolved', 'Encerrados', undefined],
    ['clientes', 'Clientes', undefined],
  ];
  const VAZIO: Record<Exclude<OwnerTab, 'clientes'>, string> = {
    queue: 'Fila vazia: ninguém esperando atendimento.',
    mine: 'Nenhum atendimento com você agora. Assuma um na Fila.',
    active: 'Nenhum atendimento em aberto.',
    resolved: 'Nenhum atendimento encerrado nos últimos 7 dias.',
  };

  const naoLidasEquipe = staff.reduce((a, c) => a + (c.unread ?? 0), 0);
  const MODOS = [['clientes', 'Clientes', Headset, 0], ['equipe', 'Equipe do suporte', Users, naoLidasEquipe]] as const;
  const seletor = (
    <div className="flex gap-1 mx-2 mt-2 text-[12px] font-semibold">
      {MODOS.map(([id, label, Icone, n]) => (
        <button key={id} type="button" onClick={() => setModo(id)} className={cn('flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 border', modo === id ? 'border-accent text-accent bg-accent-soft' : 'border-line text-muted hover:text-ink')}>
          <Icone size={13} />{label}
          {n > 0 && <span className="min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-[10px] font-bold grid place-items-center tnum">{n}</span>}
        </button>
      ))}
    </div>
  );
  if (modo === 'equipe') return <div className="flex-1 min-h-0 flex flex-col">{seletor}<StaffHome chats={staff} onOpen={onOpen} /></div>;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {seletor}
      <div className="grid grid-cols-5 gap-0.5 m-2 rounded-lg bg-field p-1 text-[10.5px] font-semibold">
        {ABAS.map(([id, label, n]) => (
          <button key={id} type="button" onClick={() => setAba(id)} className={cn('rounded-md py-1.5 px-0.5 truncate', aba === id ? 'bg-side text-white' : 'text-muted hover:text-ink')}>
            {label}{!!n && <span className={cn('ml-0.5 tnum', id === 'queue' && aba !== id && 'text-danger')}>{n}</span>}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        {aba !== 'clientes' && (
          lista.isLoading ? <p className="p-4 text-sm text-faint">Carregando…</p> : !chats.length ? (
            <p className="p-4 text-sm text-muted">{VAZIO[aba]}{aba === 'queue' && <> Para puxar conversa, escolha em <b>Clientes</b>.</>}</p>
          ) : (
            <ul className="divide-y divide-line">
              {chats.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => onOpen(c.id)} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field">
                    <span className="w-8 h-8 rounded-[11px] bg-accent-soft text-accent-ink grid place-items-center text-[11px] font-bold shrink-0">{iniciais(c.name)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1">
                        <span className="truncate text-sm font-medium text-ink">{c.name}</span>
                        {c.ticket && <span className="text-[10.5px] text-faint shrink-0">#{c.ticket.number}</span>}
                        {c.ticket && aba !== 'resolved'
                          ? <span className={cn('ml-auto text-[10.5px] shrink-0', c.ticket.status === 'open' ? 'text-danger font-semibold' : 'text-faint')} title="Esperando desde">{espera(c.ticket.openedAt)}</span>
                          : c.lastMessageAt && <span className="ml-auto text-[10.5px] text-faint shrink-0">{hora(c.lastMessageAt)}</span>}
                      </span>
                      <span className={cn('block truncate text-[12px]', c.unread ? 'text-ink font-medium' : 'text-muted')}>{c.lastMessagePreview ?? 'Sem mensagens'}</span>
                      {c.ticket?.assigneeName && aba !== 'mine' && (
                        <span className="block truncate text-[10.5px] text-faint">{c.ticket.status === 'resolved' ? `Encerrado por ${c.ticket.resolvedByName ?? c.ticket.assigneeName}` : `Com ${c.ticket.assigneeName}`}</span>
                      )}
                    </span>
                    {!!c.unread && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[10px] font-bold grid place-items-center tnum">{c.unread}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
        {aba === 'clientes' && (
          <>
            <div className="px-2 pb-2">
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente" aria-label="Buscar cliente" className="w-full rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent/40" />
            </div>
            {tenants.isLoading ? <p className="p-4 text-sm text-faint">Carregando…</p> : (
              <ul className="divide-y divide-line">
                {clientes.map((t) => (
                  <li key={t.id}>
                    <button type="button" disabled={abrir.isPending} onClick={() => void falarCom(t.id)} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field">
                      <span className="w-8 h-8 rounded-[11px] bg-field text-muted grid place-items-center text-[11px] font-bold shrink-0">{iniciais(t.name)}</span>
                      <span className="flex-1 min-w-0 truncate text-sm text-ink">{t.name}</span>
                      {!t.isActive && <span className="text-[10.5px] text-faint">inativo</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Equipe do suporte (docs/chat-interno.md#equipe-do-suporte): o canal com todos os super_admins
 * fixado no topo, as conversas diretas e, embaixo, os colegas (clicar abre a direta).
 */
/** Dono por marcação: a equipe da empresa dele ou a equipe do suporte, um seletor em cima. */
export function TeamAndStaffHome({ chats, staff, loading, onOpen }: { chats: InternalChat[]; staff: InternalChat[]; loading: boolean; onOpen: (id: string) => void }) {
  const [modo, setModo] = useState<'empresa' | 'suporte'>('empresa');
  const n = (xs: InternalChat[]) => xs.reduce((a, c) => a + (c.unread ?? 0), 0);
  const MODOS = [['empresa', 'Minha equipe', Users, n(chats)], ['suporte', 'Equipe do suporte', Headset, n(staff)]] as const;
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex gap-1 mx-2 mt-2 text-[12px] font-semibold">
        {MODOS.map(([id, label, Icone, k]) => (
          <button key={id} type="button" onClick={() => setModo(id)} className={cn('flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 border', modo === id ? 'border-accent text-accent bg-accent-soft' : 'border-line text-muted hover:text-ink')}>
            <Icone size={13} />{label}
            {k > 0 && <span className="min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-[10px] font-bold grid place-items-center tnum">{k}</span>}
          </button>
        ))}
      </div>
      {modo === 'suporte' ? <StaffHome chats={staff} onOpen={onOpen} /> : <Home chats={chats} loading={loading} onOpen={onOpen} />}
    </div>
  );
}

function StaffHome({ chats, onOpen }: { chats: InternalChat[]; onOpen: (id: string) => void }) {
  const colegas = useStaffUsers(true);
  const abrir = useOpenStaffChat();
  async function falarCom(userId: string) {
    try { const c = await abrir.mutateAsync(userId); onOpen(c.id); } catch (err) { toast.err(err); }
  }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin mt-2">
      <ul className="divide-y divide-line">
        {chats.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c.id)} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field">
              {c.isGroup
                ? <span className="w-8 h-8 rounded-[11px] bg-gradient-to-br from-accent to-accent-hover text-white grid place-items-center shrink-0 shadow-sm"><Users size={15} /></span>
                : <span className="w-8 h-8 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[11px] font-bold shrink-0">{iniciais(c.name)}</span>}
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1"><span className="truncate text-sm font-medium text-ink">{c.name}</span>{c.lastMessageAt && <span className="ml-auto text-[10.5px] text-faint shrink-0">{hora(c.lastMessageAt)}</span>}</span>
                <span className={cn('block truncate text-[12px]', c.unread ? 'text-ink font-medium' : 'text-muted')}>{c.lastMessagePreview ?? (c.isGroup ? 'Todo o suporte participa' : 'Sem mensagens')}</span>
              </span>
              {!!c.unread && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[10px] font-bold grid place-items-center tnum">{c.unread}</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="px-3 pt-3 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-faint">Colegas</p>
      {colegas.isLoading ? <p className="px-3 py-2 text-sm text-faint">Carregando…</p> : !colegas.data?.length ? (
        <p className="px-3 py-2 text-sm text-muted">Ninguém mais no suporte ainda.</p>
      ) : (
        <ul className="divide-y divide-line">
          {colegas.data.map((u) => (
            <li key={u.id}>
              <button type="button" disabled={abrir.isPending} onClick={() => void falarCom(u.id)} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field">
                <span className="relative w-8 h-8 rounded-full bg-field text-muted grid place-items-center text-[11px] font-bold shrink-0">
                  {iniciais(u.name)}
                  <span className={cn('absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-panel', u.online ? 'bg-ok' : 'bg-faint')} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-sm text-ink">{u.name}</span>
                  <span className="block text-[11.5px] text-faint">{u.online ? 'Online agora' : 'Offline'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "agora", "12 min", "3 h", "2 d" — há quanto tempo o atendimento espera. */
function espera(iso: string) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} d`;
}

/**
 * Faixa do canal de suporte com o atendimento. Cliente: se está na fila (e a posição) ou com
 * quem. Suporte (logado como ele mesmo): assumir, devolver à fila e encerrar.
 */
export function SupportTicketBar({ ticket, owner, actions, meId }: { ticket: SupportTicket | null | undefined; owner: boolean; actions: boolean; meId: string }) {
  const acao = useSupportTicketAction();
  const run = (action: 'assign' | 'release' | 'resolve', ok: string) => {
    if (!ticket) return;
    acao.mutate({ id: ticket.id, action }, { onSuccess: () => toast.ok(ok), onError: (err) => toast.err(err) });
  };
  const ativo = ticket && ticket.status !== 'resolved' ? ticket : null;
  const texto = !ativo
    ? owner ? 'Sem atendimento aberto. Responder abre um, já com você.' : 'Canal direto com o suporte do sistema — toda a sua equipe vê.'
    : ativo.status === 'open'
      ? owner ? `#${ativo.number} na fila há ${espera(ativo.openedAt)}` : `Atendimento #${ativo.number} na fila${ativo.position ? ` — posição ${ativo.position}` : ''}. Já já alguém do suporte responde.`
      : owner ? `#${ativo.number} com ${ativo.assigneeId === meId ? 'você' : ativo.assigneeName ?? 'o suporte'}` : `Atendimento #${ativo.number} em andamento com ${ativo.assigneeName ?? 'o suporte'}.`;
  return (
    <div className="flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] text-muted border-b border-line bg-accent-soft/40">
      <Headset size={13} className="shrink-0 text-accent" />
      <span className="flex-1 min-w-0 truncate" title={texto}>{texto}</span>
      {actions && ativo && (
        <span className="flex gap-1 shrink-0">
          {ativo.assigneeId !== meId && <button type="button" disabled={acao.isPending} onClick={() => run('assign', 'Atendimento com você.')} className="rounded px-1.5 py-0.5 bg-accent text-white font-semibold hover:bg-accent-hover">Assumir</button>}
          {ativo.status === 'in_progress' && <button type="button" disabled={acao.isPending} onClick={() => run('release', 'Devolvido para a fila.')} className="rounded px-1.5 py-0.5 border border-line hover:bg-field" title="Devolver para a fila">Fila</button>}
          <button type="button" disabled={acao.isPending} onClick={() => run('resolve', 'Atendimento encerrado.')} className="rounded px-1.5 py-0.5 border border-line hover:bg-field text-ok font-semibold">Encerrar</button>
        </span>
      )}
    </div>
  );
}

/**
 * Lista de conversas + equipe (online primeiro) + novo grupo. Na aba Conversas também aparece
 * quem está online (faixa no topo + ponto verde na conversa direta) — antes só a aba Equipe dizia.
 */
export function Home({ chats, loading, onOpen }: { chats: InternalChat[]; loading: boolean; onOpen: (id: string) => void }) {
  const [aba, setAba] = useState<'chats' | 'equipe' | 'grupo'>(chats.length ? 'chats' : 'equipe');
  const users = useInternalUsers(true);
  const meId = useMe().data?.id;
  const onlineAgora = (users.data ?? []).filter((u) => u.online);
  const onlineIds = new Set(onlineAgora.map((u) => u.id));
  const create = useCreateInternalChat();
  const [marcados, setMarcados] = useState<string[]>([]);
  const [nome, setNome] = useState('');

  async function abrirCom(userIds: string[], name?: string) {
    try {
      const c = await create.mutateAsync({ userIds, name });
      setMarcados([]); setNome('');
      onOpen(c.id);
    } catch (err) { toast.err(err); }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="grid grid-cols-3 gap-1 m-2 rounded-lg bg-field p-1 text-[11.5px] font-semibold">
        {([['chats', 'Conversas'], ['equipe', 'Equipe'], ['grupo', 'Novo grupo']] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setAba(id)} className={cn('rounded-md py-1.5', aba === id ? 'bg-side text-white' : 'text-muted hover:text-ink')}>{label}</button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        {aba === 'chats' && (
          loading ? <p className="p-4 text-sm text-faint">Carregando…</p> : !chats.length ? (
            <p className="p-4 text-sm text-muted">Nenhuma conversa ainda. Escolha alguém em <b>Equipe</b>.</p>
          ) : (
            <>
            {onlineAgora.length > 0 && (
              <div className="px-3 pt-1 pb-2 border-b border-line">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted mb-1.5"><span className="inline-block w-1.5 h-1.5 rounded-full bg-ok mr-1 align-middle" />Online agora · {onlineAgora.length}</p>
                <div className="flex gap-2 overflow-x-auto scrollbar-thin pb-0.5">
                  {onlineAgora.map((u) => (
                    <button key={u.id} type="button" disabled={create.isPending} onClick={() => void abrirCom([u.id])} title={`Conversar com ${u.name}`} className="flex flex-col items-center w-12 shrink-0 group">
                      <span className="relative w-9 h-9 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[11px] font-bold group-hover:ring-2 group-hover:ring-accent/40">
                        {iniciais(u.name)}
                        <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-panel bg-ok" />
                      </span>
                      <span className="mt-0.5 w-full truncate text-center text-[10.5px] text-muted">{u.name.split(' ')[0]}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <ul className="divide-y divide-line">
              {chats.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => onOpen(c.id)} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field">
                    {c.isSupport
                      ? <span className="w-8 h-8 rounded-[11px] bg-gradient-to-br from-accent to-accent-hover text-white grid place-items-center shrink-0 shadow-sm"><Headset size={15} /></span>
                      : (
                        <span className="relative w-8 h-8 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[11px] font-bold shrink-0">
                          {c.isGroup ? <Users size={14} /> : iniciais(c.name)}
                          {outroDaDireta(c, meId) && <span className={cn('absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-panel', onlineIds.has(outroDaDireta(c, meId)!) ? 'bg-ok' : 'bg-faint')} title={onlineIds.has(outroDaDireta(c, meId)!) ? 'Online agora' : 'Offline'} />}
                        </span>
                      )}
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1"><span className="truncate text-sm font-medium text-ink">{c.name}</span>{c.lastMessageAt && <span className="ml-auto text-[10.5px] text-faint shrink-0">{hora(c.lastMessageAt)}</span>}</span>
                      <span className="block truncate text-[12px] text-muted">{c.lastMessagePreview ?? (c.isGroup ? `${c.members.length} membros` : 'Sem mensagens')}</span>
                    </span>
                    {!!c.unread && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[10px] font-bold grid place-items-center tnum">{c.unread}</span>}
                  </button>
                </li>
              ))}
            </ul>
            </>
          )
        )}
        {(aba === 'equipe' || aba === 'grupo') && (
          users.isLoading ? <p className="p-4 text-sm text-faint">Carregando…</p> : !users.data?.length ? (
            <p className="p-4 text-sm text-muted">Ninguém mais na equipe.</p>
          ) : (
            <ul className="divide-y divide-line">
              {users.data.map((u) => {
                const on = marcados.includes(u.id);
                return (
                  <li key={u.id}>
                    <button
                      type="button"
                      disabled={create.isPending}
                      onClick={() => (aba === 'equipe' ? void abrirCom([u.id]) : setMarcados((m) => (on ? m.filter((x) => x !== u.id) : [...m, u.id])))}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-field"
                    >
                      <span className="relative w-8 h-8 rounded-full bg-field text-muted grid place-items-center text-[11px] font-bold shrink-0">
                        {iniciais(u.name)}
                        <span className={cn('absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-panel', u.online ? 'bg-ok' : 'bg-faint')} />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-sm text-ink">{u.name}</span>
                        <span className="block text-[11.5px] text-faint">{u.online ? 'Online agora' : 'Offline'}</span>
                      </span>
                      {aba === 'grupo' && <span className={cn('w-5 h-5 rounded border grid place-items-center', on ? 'bg-accent border-accent text-white' : 'border-line')}>{on && <Check size={12} />}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        )}
      </div>
      {aba === 'grupo' && (
        <form className="flex gap-2 p-2 border-t border-line" onSubmit={(e) => { e.preventDefault(); if (marcados.length && nome.trim()) void abrirCom(marcados, nome.trim()); }}>
          <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={60} placeholder={`Nome do grupo (${marcados.length} selecionado${marcados.length === 1 ? '' : 's'})`} className="flex-1 min-w-0 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent/40" />
          <button type="submit" disabled={!marcados.length || !nome.trim() || create.isPending} className="rounded-lg bg-accent px-3 text-white disabled:opacity-50" aria-label="Criar grupo"><Plus size={15} /></button>
        </form>
      )}
    </div>
  );
}
