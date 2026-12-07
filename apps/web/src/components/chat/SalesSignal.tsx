'use client';
import { Lightbulb, ShieldAlert } from 'lucide-react';
import { SALES_INTENT_LABEL, SALES_OBJECTION_LABEL, SALES_PROFILE_LABEL, SALES_TEMPERATURE_LABEL, SALE_VERDICT_LABEL, type SalesSignal, type SalesTemperature } from '@atendo/shared';
import { cn } from '@/lib/utils';
import { useConversationSales, useSalesSignals } from '@/lib/hooks';

/** IA de vendas (docs/ia-vendas.md): selo na lista e faixa no chat. Só aparece para quem a API devolve. */

const TEMP: Record<SalesTemperature, { emoji: string; cls: string }> = {
  hot: { emoji: '🔥', cls: 'bg-danger-soft text-danger-ink' },
  warm: { emoji: '🌤️', cls: 'bg-warn-soft text-warn-ink' },
  cooling: { emoji: '🧊', cls: 'bg-wait-soft text-wait' },
  cold: { emoji: '·', cls: 'bg-field text-muted' },
};

function resumo(s: SalesSignal) {
  return [
    `${SALES_TEMPERATURE_LABEL[s.temperature]} · ${SALES_INTENT_LABEL[s.intent]}`,
    s.objection && `Objeção: ${SALES_OBJECTION_LABEL[s.objection]}`,
    s.profile && `Perfil: ${SALES_PROFILE_LABEL[s.profile]}`,
    s.reason,
    s.tip && `Dica: ${s.tip}`,
  ].filter(Boolean).join('\n');
}

/** Selo do card da lista. Frio não aparece: a lista fica limpa e o que pede ação salta. */
export function SeloVenda({ conversationId }: { conversationId: string }) {
  const s = useSalesSignals().data?.get(conversationId);
  if (!s || s.temperature === 'cold') return null;
  const t = TEMP[s.temperature];
  return (
    <span title={resumo(s)} className={cn('inline-flex items-center gap-0.5 text-[10px] font-semibold rounded-md px-1.5 py-0.5 shrink-0', t.cls)}>
      {t.emoji} {SALES_TEMPERATURE_LABEL[s.temperature]}
    </span>
  );
}

/** Faixa abaixo do cabeçalho do chat: como a IA lê o cliente, a dica e a conferência do "comprou". */
export function FaixaVenda({ conversationId }: { conversationId: string }) {
  const { data } = useConversationSales(conversationId);
  const s = data?.signal;
  // conferência que pede atenção: a última, divergente e ainda sem revisão do gestor
  const alerta = data?.checks.find((c) => c.verdict !== 'confirmed' && !c.reviewedAt);
  if (!s && !alerta) return null;
  return (
    <div className="px-3 sm:px-4 py-1.5 border-b border-line bg-panel text-[12px] flex flex-wrap items-center gap-x-2 gap-y-1">
      {s && (
        <>
          <span className={cn('inline-flex items-center gap-1 font-semibold rounded-md px-1.5 py-0.5 shrink-0', TEMP[s.temperature].cls)} title={s.reason}>
            {TEMP[s.temperature].emoji} {SALES_TEMPERATURE_LABEL[s.temperature]}
          </span>
          <span className="text-ink font-medium shrink-0">{SALES_INTENT_LABEL[s.intent]}</span>
          {s.objection && <span className="text-muted shrink-0">· Objeção: {SALES_OBJECTION_LABEL[s.objection]}</span>}
          {s.profile && <span className="text-muted shrink-0">· {SALES_PROFILE_LABEL[s.profile]}</span>}
          {s.tip && (
            <span className="inline-flex items-start gap-1 text-accent-ink min-w-0 basis-full sm:basis-auto sm:flex-1" title={s.reason}>
              <Lightbulb size={13} className="shrink-0 mt-px" /><span className="min-w-0">{s.tip}</span>
            </span>
          )}
        </>
      )}
      {alerta && (
        <span className="inline-flex items-start gap-1 text-warn-ink basis-full" title={alerta.evidence ? `Trecho: "${alerta.evidence}"` : undefined}>
          <ShieldAlert size={13} className="shrink-0 mt-px" />
          <span className="min-w-0"><b>{SALE_VERDICT_LABEL[alerta.verdict]}</b> no encerramento de {new Date(alerta.closedAt).toLocaleDateString('pt-BR')}: {alerta.reason}</span>
        </span>
      )}
    </div>
  );
}
