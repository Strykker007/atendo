'use client';
import { useState } from 'react';
import { Plus, QrCode, ArrowLeftRight, RefreshCw, Trash2, Power, ShieldCheck, Smartphone, BookUser, Unplug, RotateCw, Lock, Pencil } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useCan, useDepartments, useMe, useNumbers, useConnectNumber, useUpdateNumber, useDeleteNumber, useDisconnectNumber, useRestartNumber, useUsage, useSyncPhonebook, type NumberItem } from '@/lib/hooks';
import { Button } from '@/components/ui/Button';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { CreateNumberModal, SwitchProviderModal, EditNumberModal } from '@/components/numbers/NumberDialogs';
import { SendingCard } from '@/components/numbers/SendingCard';
import { MetaBusinessLine } from '@/components/numbers/MetaBusinessLine';
import { MetaRegistrationNotice } from '@/components/numbers/MetaRegistrationNotice';
import { NumberReceivers } from '@/components/numbers/NumberReceivers';
import { AttendanceModeAll, NumberAttendanceModeSelect } from '@/components/numbers/AttendanceMode';
import { QrModal } from '@/components/numbers/QrModal';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { NUMBER_PALETTE } from '@/components/chat/ChannelBadge';
import { Modal } from '@/components/ui/Modal';
import { WaRemovedCard, WaRemovedExplanation } from '@/components/numbers/WaRemovedNotice';
import { ReceiveStalledCard } from '@/components/numbers/ReceiveStalledNotice';
import { NumberSyncCard } from '@/components/numbers/NumberSyncNotice';
import { ApiError } from '@/lib/api';

const STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: 'Conectado', cls: 'bg-ok' },
  pending_qr: { label: 'Aguardando QR', cls: 'bg-warn' },
  disconnected: { label: 'Desconectado', cls: 'bg-faint' },
  error: { label: 'Erro', cls: 'bg-danger' },
};

export default function NumerosPage() {
  // a API já recusava sem esta permissão; a tela é que continuava oferecendo o botão
  const podeGerenciar = useCan('numbers.manage');
  // reservar decide quem enxerga o número: só o admin da conta (a API recusa os demais)
  const me = useMe();
  const podeReservar = me.data?.role === 'tenant_admin' || !!me.data?.impersonatorId;
  const departamentos = useDepartments();
  const deptAtivos = (departamentos.data ?? []).filter((d) => d.isActive);
  const numbers = useNumbers();
  const usage = useUsage();
  const connect = useConnectNumber();
  const syncAgenda = useSyncPhonebook();
  const update = useUpdateNumber();
  const remove = useDeleteNumber();
  const disconnect = useDisconnectNumber();
  const restart = useRestartNumber();
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState<NumberItem | null>(null);
  const [editing, setEditing] = useState<NumberItem | null>(null);
  const [qr, setQr] = useState<{ id: string; initial?: string } | null>(null);
  const [deleting, setDeleting] = useState<NumberItem | null>(null);
  const [disconnecting, setDisconnecting] = useState<NumberItem | null>(null);
  /** reconectar caiu na pausa após queda forçada pelo WhatsApp: confirma o risco antes */
  const [pausado, setPausado] = useState<NumberItem | null>(null);

  // null = ilimitado; undefined = ainda carregando/sem plano
  const max = usage.data?.limits?.maxNumbers;
  const count = numbers.data?.filter((n) => n.isActive).length ?? 0;

  const [busyId, setBusyId] = useState<string | null>(null); // qual card está com ação em andamento

  const afterConnect = (r: { id: string; qrCode?: string; provider: string }) => {
    if (r.provider === 'evolution') setQr({ id: r.id, initial: r.qrCode });
  };

  async function reconnect(n: NumberItem, force = false) {
    setBusyId(n.id);
    // Evolution: abre o modal na hora em "Gerando QR…" — o QR chega quando a API responder
    if (n.provider === 'evolution') setQr({ id: n.id });
    try {
      const r = await connect.mutateAsync({ id: n.id, force });
      if (n.provider === 'evolution') setQr({ id: n.id, initial: r.qrCode });
      else toast.ok(r.status === 'connected' ? 'Credenciais válidas' : 'Não foi possível validar');
    } catch (err) {
      if (n.provider === 'evolution') setQr(null);
      // pausa após queda forçada: a API recusou de propósito — explica e deixa decidir
      if (err instanceof ApiError && err.code === 'reconnect_paused') setPausado(n);
      else toast.err(err);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleReserved(n: NumberItem) {
    setBusyId(n.id);
    try {
      await update.mutateAsync({ id: n.id, reserved: !n.reserved });
      toast.ok(n.reserved ? 'Número liberado: quem opera todos os números volta a vê-lo' : 'Número reservado: só quem está marcado nele em Equipe vê as conversas');
    } catch (err) {
      toast.err(err);
    } finally {
      setBusyId(null);
    }
  }

  async function setDepartamento(n: NumberItem, departmentId: string | null) {
    setBusyId(n.id);
    try {
      await update.mutateAsync({ id: n.id, defaultDepartmentId: departmentId });
      toast.ok(departmentId ? 'Pronto: as conversas deste número (as sem departamento) ficaram neste departamento' : 'As próximas conversas deste número entram sem departamento');
    } catch (err) {
      toast.err(err);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(n: NumberItem) {
    setBusyId(n.id);
    try {
      await update.mutateAsync({ id: n.id, isActive: !n.isActive });
      toast.ok(n.isActive ? 'Número desativado' : 'Número ativado');
    } catch (err) {
      toast.err(err);
    } finally {
      setBusyId(null);
    }
  }

  async function setColor(n: NumberItem, color: string) {
    if (n.color === color) return;
    setBusyId(n.id);
    try {
      await update.mutateAsync({ id: n.id, color });
    } catch (err) {
      toast.err(err);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 md:p-8 space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Números</h1>
            <p className="text-sm text-muted">
              Cada número é um canal de atendimento. {max !== undefined && <>Plano <b>{usage.data?.plan}</b>: {max === null ? `${count} números (ilimitado)` : `${count}/${max} números`}.</>}
            </p>
          </div>
          {podeGerenciar && <Button onClick={() => setCreating(true)} disabled={max != null && count >= max} icon={<Plus size={16} />}>Novo número</Button>}
        </header>

        {/* modo de atendimento em todos os números de uma vez (docs/contatos-isentos.md#modo-do-número) */}
        {podeReservar && (numbers.data?.length ?? 0) > 1 && <AttendanceModeAll />}

        {numbers.isLoading && <SkeletonCards count={2} />}
        {numbers.data?.length === 0 && (
          <div className="rounded-2xl border border-dashed border-line bg-panel p-12 text-center text-muted">
            <Smartphone size={36} className="mx-auto mb-3 text-faint" />
            <p className="font-medium text-ink">Nenhum número ainda</p>
            <p className="text-sm">Cadastre o primeiro número para começar a receber mensagens.</p>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {numbers.data?.map((n) => {
            const st = STATUS[n.status] ?? STATUS.disconnected;
            // admin gerencia todos; os demais, só os números que atendem (a API decide: `manageable`)
            const gerencia = podeGerenciar && n.manageable !== false;
            return (
              <div key={n.id} className={cn('rounded-2xl bg-panel border border-line p-4 space-y-3', !n.isActive && 'opacity-60')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium truncate flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: n.color }} aria-hidden />
                      {n.label}
                    </div>
                    <div className="text-sm text-muted">+{n.phone}</div>
                  </div>
                  <span className={cn('inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full px-2.5 py-1', n.provider === 'meta' ? 'bg-meta-soft text-meta-ink' : 'bg-evo-soft text-evo-ink')}>
                    {n.provider === 'meta' ? <ShieldCheck size={13} /> : <QrCode size={13} />}
                    {n.provider === 'meta' ? 'Meta Cloud API' : 'Conexão Web'}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-sm">
                  <span className={cn('w-2.5 h-2.5 rounded-full', st.cls)} />
                  <span className="text-ink">{st.label}</span>
                  {!n.isActive && <span className="text-xs text-faint">· desativado</span>}
                  {n.reserved && !podeReservar && <span className="inline-flex items-center gap-1 text-xs text-muted"><Lock size={11} /> reservado</span>}
                </div>
                {/* portfólio da Meta dono do número (permissão business_management) */}
                {n.provider === 'meta' && gerencia && <MetaBusinessLine numberId={n.id} />}
                {n.provider === 'meta' && gerencia && <MetaRegistrationNotice numberId={n.id} />}

                {/* número reservado (docs/18-perfis-de-acesso.md#número-reservado) */}
                {podeReservar && (
                  <label className="flex items-start gap-2 rounded-lg bg-field px-3 py-2 text-[12.5px] cursor-pointer">
                    <input type="checkbox" className="mt-0.5" checked={!!n.reserved} disabled={busyId === n.id} onChange={() => void toggleReserved(n)} />
                    <span>
                      <span className="inline-flex items-center gap-1 font-semibold text-ink"><Lock size={12} /> Reservado</span>
                      <span className="block text-muted">Só quem tem este número marcado em Equipe vê as conversas dele. Quem está com &quot;todos os números&quot; deixa de ver.</span>
                    </span>
                  </label>
                )}
                {/* departamento do número (docs/departamentos.md#departamento-do-número) */}
                {podeReservar && deptAtivos.length > 0 && (
                  <label className="flex flex-wrap items-center gap-2 rounded-lg bg-field px-3 py-2 text-[12.5px]">
                    <span className="font-semibold text-ink">Departamento das conversas</span>
                    <select className="rounded-md bg-panel border border-line px-2 py-1 text-[12.5px]" value={n.defaultDepartmentId ?? ''} disabled={busyId === n.id} onChange={(e) => void setDepartamento(n, e.target.value || null)}>
                      <option value="">Nenhum</option>
                      {deptAtivos.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                    <span className="w-full text-muted">Toda conversa que entra por este número já nasce neste departamento (o filtro por departamento passa a funcionar). Transferir para outro continua valendo.</span>
                  </label>
                )}
                {/* modo de atendimento (docs/contatos-isentos.md#modo-do-número) */}
                {podeReservar && <NumberAttendanceModeSelect number={n} />}
                {/* quem recebe atendimento automático (docs/distribuicao-por-numero.md) */}
                {podeReservar && <NumberReceivers number={n} />}

                {/* cor do canal: é ela que identifica o número na lista de conversas e no chat */}
                {gerencia && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted mr-1">Cor</span>
                    {NUMBER_PALETTE.map((c) => (
                      <button
                        type="button"
                        key={c}
                        title={c}
                        aria-label={`Usar a cor ${c}`}
                        onClick={() => setColor(n, c)}
                        disabled={busyId === n.id}
                        className="w-5 h-5 rounded-full transition"
                        style={{ background: c, boxShadow: n.color === c ? `0 0 0 2px var(--panel, white), 0 0 0 4px ${c}` : undefined }}
                      />
                    ))}
                  </div>
                )}

                <WaRemovedCard number={n} />
                <ReceiveStalledCard number={n} />
                <NumberSyncCard number={n} />

                {n.isActive && <SendingCard number={n} />}

                <div className="flex flex-wrap gap-2">
                  {gerencia && n.provider === 'evolution' && n.status !== 'connected' && (
                    <Button size="sm" icon={<QrCode size={14} />} onClick={() => reconnect(n)} loading={busyId === n.id && connect.isPending} loadingText="Gerando QR…">Conectar (QR)</Button>
                  )}
                  {gerencia && (n.provider === 'meta' || n.status === 'connected') && (
                    <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => reconnect(n)} loading={busyId === n.id && connect.isPending} loadingText="Validando…">Revalidar</Button>
                  )}
                  {gerencia && <>
                    {/* agenda do celular: roda sozinha a cada 6 h; o botão é para não esperar */}
                    {n.provider === 'evolution' && n.status === 'connected' && (
                      <Button size="sm" variant="ghost" icon={<BookUser size={14} />} title="Atualiza o nome dos contatos com a agenda do celular" onClick={() => syncAgenda.mutateAsync(n.id).then(() => toast.ok('Sincronizando a agenda do celular. Os nomes atualizam em alguns instantes.')).catch(toast.err)} loading={syncAgenda.isPending && syncAgenda.variables === n.id}>Sincronizar agenda</Button>
                    )}
                    {/* sem QR: resolve conexão travada; chave corrompida só com Desconectar + QR (ReceiveStalledCard) */}
                    {n.provider === 'evolution' && n.status === 'connected' && (
                      <Button size="sm" variant="ghost" icon={<RotateCw size={14} />} title="Fecha e reabre a conexão com o WhatsApp, sem ler QR de novo" onClick={() => { setBusyId(n.id); restart.mutateAsync(n.id).then(() => toast.ok('Conexão reiniciada. Mande uma mensagem de teste para o número em 1 minuto.')).catch(toast.err).finally(() => setBusyId(null)); }} loading={busyId === n.id && restart.isPending} loadingText="Reiniciando…">Reiniciar conexão</Button>
                    )}
                    {n.provider === 'evolution' && n.status === 'connected' && (
                      <Button size="sm" variant="ghost" icon={<Unplug size={14} />} title="Encerra a sessão do WhatsApp; o número e as conversas ficam" onClick={() => setDisconnecting(n)} disabled={busyId === n.id}>Desconectar</Button>
                    )}
                    <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => setEditing(n)} disabled={busyId === n.id}>Editar</Button>
                    <Button size="sm" variant="ghost" icon={<ArrowLeftRight size={14} />} onClick={() => setSwitching(n)} disabled={busyId === n.id}>{n.provider === 'meta' ? 'Credenciais' : 'Trocar provider'}</Button>
                    <Button size="sm" variant="ghost" icon={<Power size={14} />} onClick={() => toggleActive(n)} loading={busyId === n.id && update.isPending}>{n.isActive ? 'Desativar' : 'Ativar'}</Button>
                    <Button size="sm" variant="subtle" icon={<Trash2 size={14} />} onClick={() => setDeleting(n)} disabled={busyId === n.id}>Excluir</Button>
                  </>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <CreateNumberModal open={creating} onClose={() => setCreating(false)} onDone={afterConnect} />
      <SwitchProviderModal number={switching} onClose={() => setSwitching(null)} onDone={afterConnect} />
      <EditNumberModal number={editing} onClose={() => setEditing(null)} />
      <QrModal numberId={qr?.id ?? null} initialQr={qr?.initial} onClose={() => setQr(null)} />
      {pausado && (
        <Modal open onClose={() => setPausado(null)} title="Reconectar o número" width="max-w-xl">
          <div className="space-y-4">
            <WaRemovedExplanation number={pausado} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setPausado(null)}>Reconectar mais tarde</Button>
              <Button onClick={() => { const n = pausado; setPausado(null); reconnect(n, true); }}>Reconectar agora</Button>
            </div>
          </div>
        </Modal>
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Excluir número"
        danger
        confirmLabel="Excluir"
        text={`"${deleting?.label}" será desconectado e sai da lista, junto com as conversas dele. O histórico fica guardado: cadastrar este mesmo telefone de novo nesta conta traz as conversas de volta.`}
        onConfirm={async () => { if (!deleting) return; try { await remove.mutateAsync(deleting.id); toast.ok('Número excluído'); } catch (err) { toast.err(err); throw err; } }}
      />
      <ConfirmDialog
        open={!!disconnecting}
        onClose={() => setDisconnecting(null)}
        title="Desconectar número"
        confirmLabel="Desconectar"
        text={`A sessão de "${disconnecting?.label}" no WhatsApp será encerrada. O número e as conversas continuam aqui; para voltar, use "Conectar (QR)".`}
        onConfirm={async () => { if (!disconnecting) return; try { await disconnect.mutateAsync(disconnecting.id); toast.ok('Número desconectado'); } catch (err) { toast.err(err); throw err; } }}
      />
    </div>
  );
}

