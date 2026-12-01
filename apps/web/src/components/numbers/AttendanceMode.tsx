'use client';
import { useState } from 'react';
import { toast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { useSetAttendanceModeAll, useUpdateNumber, type NumberAttendanceMode, type NumberItem } from '@/lib/hooks';

/** Modos de atendimento do número (docs/contatos-isentos.md#modo-do-número). */
export const ATTENDANCE_MODES: { id: NumberAttendanceMode; nome: string; ajuda: string }[] = [
  { id: 'normal', nome: 'Atendimento com relatório', ajuda: 'Fila Aguardando → Atendendo → Encerrado, com dono e relatório.' },
  { id: 'exempt', nome: 'Sem relatório, com fila', ajuda: 'Continua a fila (assumir e encerrar), mas fica fora dos relatórios.' },
  { id: 'free', nome: 'Livre, sem relatório', ajuda: 'Sem fila: ninguém assume nem encerra, qualquer um responde. Fora dos relatórios.' },
  { id: 'free_reported', nome: 'Livre, com relatório', ajuda: 'Sem fila, mas conta volume de conversas e mensagens nos relatórios (tempo de atendimento e encerramentos não se aplicam).' },
];

const ajudaDe = (m: NumberAttendanceMode) => ATTENDANCE_MODES.find((x) => x.id === m)?.ajuda ?? '';

/** Seletor do modo de um número (cartão em Números). Só o admin da conta. */
export function NumberAttendanceModeSelect({ number }: { number: NumberItem }) {
  const update = useUpdateNumber();
  const atual = number.attendanceMode ?? 'normal';
  async function mudar(m: NumberAttendanceMode) {
    try {
      await update.mutateAsync({ id: number.id, attendanceMode: m });
      toast.ok('Modo de atendimento salvo: as conversas abertas deste número já seguem o modo novo');
    } catch (err) {
      toast.err(err);
    }
  }
  return (
    <label className="flex flex-wrap items-center gap-2 rounded-lg bg-field px-3 py-2 text-[12.5px]">
      <span className="font-semibold text-ink">Modo de atendimento</span>
      <select className="rounded-md bg-panel border border-line px-2 py-1 text-[12.5px]" value={atual} disabled={update.isPending} onChange={(e) => void mudar(e.target.value as NumberAttendanceMode)}>
        {ATTENDANCE_MODES.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
      </select>
      <span className="w-full text-muted">{ajudaDe(atual)}</span>
    </label>
  );
}

/** Mesmo modo em todos os números de uma vez (cabeçalho de Números). Só o admin da conta. */
export function AttendanceModeAll() {
  const setAll = useSetAttendanceModeAll();
  const [modo, setModo] = useState<NumberAttendanceMode>('normal');
  const [confirmando, setConfirmando] = useState(false);
  async function aplicar() {
    try {
      const r = await setAll.mutateAsync(modo);
      toast.ok(r.updated ? `Modo aplicado em ${r.updated} número(s)` : 'Todos os números já estavam neste modo');
    } catch (err) {
      toast.err(err);
      throw err;
    }
  }
  const nome = ATTENDANCE_MODES.find((m) => m.id === modo)?.nome ?? '';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-panel border border-line px-3 py-2 text-[12.5px]">
      <span className="font-semibold text-ink">Modo em todos os números</span>
      <select className="rounded-md bg-field border border-line px-2 py-1 text-[12.5px]" value={modo} onChange={(e) => setModo(e.target.value as NumberAttendanceMode)}>
        {ATTENDANCE_MODES.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
      </select>
      <button type="button" onClick={() => setConfirmando(true)} className="rounded-md px-2.5 py-1 font-semibold text-accent-ink hover:bg-accent-soft">Aplicar</button>
      <ConfirmDialog
        open={confirmando}
        title="Aplicar a todos os números?"
        text={`Todos os números passam para "${nome}". ${ajudaDe(modo)} As conversas abertas mudam na hora; as encerradas seguem o modo novo quando o contato voltar a falar.`}
        confirmLabel="Aplicar"
        onConfirm={aplicar}
        onClose={() => setConfirmando(false)}
      />
    </div>
  );
}
