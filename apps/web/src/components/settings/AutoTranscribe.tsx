'use client';
import { AudioLines, AlertTriangle, ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useAutoTranscribe, useCan, useReadImages, useSaveAutoTranscribe, useSaveReadImages } from '@/lib/hooks';

/**
 * Transcrição automática dos áudios que a IA lê (docs/transcricao-de-audio.md#transcrição-automática-para-a-ia).
 * Sem ela, o agente e a IA de vendas não entendem o cliente que manda áudio.
 */
export function AutoTranscribeSection() {
  const { feature, data } = useAutoTranscribe();
  const save = useSaveAutoTranscribe();
  if (!feature || !data?.available) return null;
  const on = data.autoTranscribe;

  async function alternar() {
    try {
      await save.mutateAsync(!on);
      toast.ok(on ? 'Transcrição automática desligada' : 'Transcrição automática ligada: a IA passa a entender os áudios');
    } catch (err) { toast.err(err); }
  }

  return (
    <section className="rounded-2xl bg-panel border border-line p-5 space-y-3">
      <div>
        <h2 className="font-display font-semibold text-ink flex items-center gap-2"><AudioLines size={16} className="text-accent" /> Transcrição automática para a IA</h2>
        <p className="text-xs text-muted mt-0.5">
          Quando o cliente manda áudio, o sistema transcreve antes de o agente de IA ou a IA de vendas lerem a conversa. Sem isso, a IA não sabe o que foi falado no áudio.
          Só são transcritos os áudios que a IA vai ler. Cada áudio gasta 1 interação de IA (incluída no plano; depois, do saldo de IA).
        </p>
      </div>
      <label className="flex items-center gap-3 rounded-xl border border-line px-4 py-3 cursor-pointer">
        <input type="checkbox" checked={on} disabled={save.isPending} onChange={alternar} />
        <span className="text-sm text-ink">{on ? 'Ligada: a IA entende os áudios dos clientes' : 'Desligada: a IA não entende os áudios dos clientes'}</span>
      </label>
    </section>
  );
}

/**
 * Aviso nas telas da IA (editor do agente, IA de vendas) quando a transcrição automática está
 * desligada: o cliente fica sabendo antes de descobrir com um cliente real.
 */
export function AutoTranscribeNotice() {
  const { feature, data } = useAutoTranscribe();
  const podeLigar = useCan('billing.manage');
  const save = useSaveAutoTranscribe();
  if (!feature || !data?.available || data.autoTranscribe) return null;

  async function ligar() {
    try {
      await save.mutateAsync(true);
      toast.ok('Transcrição automática ligada: a IA passa a entender os áudios');
    } catch (err) { toast.err(err); }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm">
      <AlertTriangle size={16} className="text-warn-ink shrink-0" />
      <p className="flex-1 min-w-52 text-ink">
        <b>A IA não entende áudios.</b> Quando o cliente manda áudio, ela não sabe o que foi falado.
        {podeLigar ? ' Ligue a transcrição automática (cada áudio gasta 1 interação de IA).' : ' Peça ao administrador para ligar a transcrição automática em Configurações → Empresa.'}
      </p>
      {podeLigar && <Button onClick={ligar} disabled={save.isPending}>Ligar transcrição</Button>}
    </div>
  );
}

/** Leitura de fotos pela IA (docs/agente-ia.md#fotos-do-cliente): a foto do cliente vira descrição antes de a IA ler. */
export function ReadImagesSection() {
  const { feature, data } = useReadImages();
  const save = useSaveReadImages();
  if (!feature || !data) return null;
  const on = data.readImages;

  async function alternar() {
    try {
      await save.mutateAsync(!on);
      toast.ok(on ? 'Leitura de fotos desligada' : 'Leitura de fotos ligada: a IA passa a entender as fotos dos clientes');
    } catch (err) { toast.err(err); }
  }

  return (
    <section className="rounded-2xl bg-panel border border-line p-5 space-y-3">
      <div>
        <h2 className="font-display font-semibold text-ink flex items-center gap-2"><ImageIcon size={16} className="text-accent" /> Leitura de fotos pela IA</h2>
        <p className="text-xs text-muted mt-0.5">
          Quando o cliente manda foto (produto, receita, defeito), a IA descreve o que aparece antes de o agente, a IA de vendas ou o Argumentar lerem a conversa. Sem isso, a IA só sabe que chegou uma foto.
          Só as fotos que a IA vai ler (as 2 mais recentes). Cada foto gasta 1 interação de IA (incluída no plano; depois, do saldo de IA).
        </p>
      </div>
      <label className="flex items-center gap-3 rounded-xl border border-line px-4 py-3 cursor-pointer">
        <input type="checkbox" checked={on} disabled={save.isPending} onChange={alternar} />
        <span className="text-sm text-ink">{on ? 'Ligada: a IA entende as fotos dos clientes' : 'Desligada: a IA não vê as fotos dos clientes'}</span>
      </label>
    </section>
  );
}
