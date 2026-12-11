'use client';
import { Bot } from 'lucide-react';
import { toast } from '@/components/ui/Toast';
import { inputCls } from '@/components/ui/Modal';
import { useAiSeller, useCan, useFlows, useHasFeature, useSaveAiSellerFlow } from '@/lib/hooks';

/**
 * IA vendedora → qual fluxo o botão "Deixar a IA vender" dispara (docs/ia-vendedora.md#fluxo-próprio).
 * Padrão: o fluxo interno (só o agente vendedor). Fluxo próprio: o que a empresa montar — agente,
 * consulta de estoque por API, base de conhecimento. Ao terminar sem próxima saída, a conversa volta
 * para o vendedor.
 */
export function AiSellerFlowSection() {
  const feature = useHasFeature('ai_flows');
  const pode = useCan('flows.manage');
  const status = useAiSeller(feature.has && pode);
  const flows = useFlows();
  const save = useSaveAiSellerFlow();
  if (!feature.has || !pode || !status.data) return null;
  const atual = status.data.flowId ?? '';
  // fluxos manuais e ligados: os que fazem sentido disparar pelo botão
  const opcoes = (flows.data ?? []).filter((f) => f.trigger.type === 'manual' || f.id === atual);

  async function escolher(v: string) {
    try {
      await save.mutateAsync(v || null);
      toast.ok(v ? 'O botão "Deixar a IA vender" passa a disparar este fluxo' : 'O botão volta a usar o agente vendedor');
    } catch (err) { toast.err(err); }
  }

  return (
    <section className="rounded-2xl bg-panel border border-line p-5 space-y-3">
      <div>
        <h2 className="font-display font-semibold text-ink flex items-center gap-2"><Bot size={16} className="text-accent" /> IA vendedora: o que o botão dispara</h2>
        <p className="text-xs text-muted mt-0.5">
          No chat, o botão <b>Deixar a IA vender</b> passa a conversa para a IA no meio do atendimento. Por padrão ele usa o agente marcado como &quot;Vendedor da empresa&quot;.
          Escolha um fluxo seu para fazer mais: consultar estoque por API, usar outro agente, mandar mensagens. Quando o fluxo termina sem próxima saída, a conversa volta para o vendedor (offline: fila).
        </p>
      </div>
      <select
        className={inputCls}
        value={atual}
        disabled={save.isPending}
        onChange={(e) => escolher(e.target.value)}
      >
        <option value="">Agente vendedor{status.data.agentName ? ` (${status.data.agentName})` : ' (nenhum marcado)'}</option>
        {opcoes.map((f) => <option key={f.id} value={f.id}>Fluxo: {f.name}{f.isActive ? '' : ' (desligado)'}</option>)}
      </select>
      {status.data.flowId && status.data.inactive && <p className="text-xs text-warn-ink">Este fluxo está desligado: o botão não aparece no chat até você ligá-lo em Fluxos.</p>}
      {!opcoes.length && <p className="text-xs text-muted">Só aparecem fluxos com gatilho manual. Crie um em Fluxos com o gatilho &quot;Manual&quot;.</p>}
    </section>
  );
}
