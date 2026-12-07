'use client';
import { useState } from 'react';
import { Lightbulb, LifeBuoy, ShieldAlert, X } from 'lucide-react';
import {
  SALES_INTENT_LABEL, SALES_OBJECTION_LABEL, SALES_PROFILE_LABEL, SALES_STAGE_LABEL, SALES_TEMPERATURE_LABEL, SALE_VERDICT_LABEL,
  SELLER_TALK, SELLER_TALK_LABEL, SELLER_TONE_LABEL,
  type SalesHelp, type SalesSignal, type SalesTemperature, type SellerTone,
} from '@atendo/shared';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { useConversationSales, useSalesHelp, useSalesSignals } from '@/lib/hooks';

/** IA de vendas (docs/ia-vendas.md): selo na lista e faixa no chat. Só aparece para quem a API devolve. */

const TEMP: Record<SalesTemperature, { emoji: string; cls: string }> = {
  hot: { emoji: '🔥', cls: 'bg-danger-soft text-danger-ink' },
  warm: { emoji: '🌤️', cls: 'bg-warn-soft text-warn-ink' },
  cooling: { emoji: '🧊', cls: 'bg-wait-soft text-wait' },
  cold: { emoji: '·', cls: 'bg-field text-muted' },
};

const TOM: Record<SellerTone, string> = {
  cordial: 'bg-ok-soft text-ok',
  neutral: 'bg-warn-soft text-warn-ink',
  rude: 'bg-danger-soft text-danger-ink',
};

/** espera do cliente: até 5 min ok, até 15 atenção, mais que isso ruim */
const esperaCls = (min: number) => (min <= 5 ? 'text-ok' : min <= 15 ? 'text-warn-ink' : 'text-danger-ink');
const minutos = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`);

function resumo(s: SalesSignal) {
  return [
    `${SALES_TEMPERATURE_LABEL[s.temperature]} · ${SALES_INTENT_LABEL[s.intent]}`,
    s.stage && `Etapa: ${SALES_STAGE_LABEL[s.stage]}`,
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

/** Termômetro de quanto o vendedor fala: três casas, a do meio é o ideal. */
function Termometro({ s }: { s: SalesSignal }) {
  if (!s.sellerTalk) return null;
  return (
    <span className="inline-flex items-center gap-1 shrink-0" title={SELLER_TALK_LABEL[s.sellerTalk]}>
      <span className="inline-flex rounded overflow-hidden border border-line">
        {SELLER_TALK.map((k) => (
          <span key={k} className={cn('w-3.5 h-2', k === s.sellerTalk ? (k === 'balanced' ? 'bg-ok' : 'bg-warn') : 'bg-field')} />
        ))}
      </span>
      <span className={cn(s.sellerTalk === 'balanced' ? 'text-muted' : 'text-warn-ink')}>{SELLER_TALK_LABEL[s.sellerTalk]}</span>
    </span>
  );
}

/** Como o vendedor está atendendo: tom, quanto fala, a maior espera e o ponto a melhorar. */
function Atendimento({ s }: { s: SalesSignal }) {
  if (!s.sellerTone && !s.sellerTalk && s.slowestReplyMin === null) return null;
  return (
    <div className="basis-full flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted shrink-0">Atendimento:</span>
      {s.sellerTone && <span className={cn('font-semibold rounded-md px-1.5 py-0.5 shrink-0', TOM[s.sellerTone])}>{SELLER_TONE_LABEL[s.sellerTone]}</span>}
      <Termometro s={s} />
      {s.slowestReplyMin !== null && (
        <span className={cn('shrink-0 tnum', esperaCls(s.slowestReplyMin))} title="Maior espera do cliente por uma resposta neste atendimento">
          · Maior espera: {minutos(s.slowestReplyMin)}
        </span>
      )}
      {s.sellerNote && <span className="text-ink min-w-0 basis-full sm:basis-auto sm:flex-1">{s.sellerNote}</span>}
    </div>
  );
}

const ATALHOS = ['Como fecho a venda?', 'O cliente achou caro', 'O cliente sumiu', 'O que pergunto agora?'];

/** "Pedir ajuda à IA": o vendedor diz onde travou (ou não diz nada) e recebe o que fazer + a mensagem. */
function PedirAjuda({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const help = useSalesHelp();
  const [pergunta, setPergunta] = useState('');
  const [r, setR] = useState<SalesHelp | null>(null);
  const pedir = (q?: string) => help.mutateAsync({ conversationId, question: q ?? pergunta }).then(setR).catch(toast.err);
  const usar = () => {
    if (!r) return;
    // o campo de mensagem escuta este evento (ChatPane): entra no texto para revisar, nada é enviado
    window.dispatchEvent(new CustomEvent('atendo:insert-text', { detail: r.message }));
    onClose();
  };
  return (
    <div className="basis-full rounded-lg border border-accent/30 bg-accent-soft/40 p-2 space-y-2">
      <div className="flex items-center gap-2">
        <LifeBuoy size={13} className="text-accent shrink-0" />
        <span className="font-semibold text-ink flex-1">Ajuda da IA</span>
        <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Fechar"><X size={14} /></button>
      </div>
      <div className="flex flex-wrap gap-1">
        {ATALHOS.map((a) => (
          <button key={a} type="button" disabled={help.isPending} onClick={() => { setPergunta(a); pedir(a); }}
            className="rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent disabled:opacity-50">
            {a}
          </button>
        ))}
      </div>
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); pedir(); }}>
        <input
          value={pergunta}
          onChange={(e) => setPergunta(e.target.value)}
          maxLength={300}
          placeholder="Onde travou? (opcional)"
          className="flex-1 min-w-0 h-7 rounded-md border border-line bg-panel px-2 text-[12px] text-ink outline-none focus:border-accent"
        />
        <Button type="submit" className="h-7 px-2.5 text-[12px]" loading={help.isPending}>Pedir</Button>
      </form>
      {r && (
        <div className="space-y-1.5">
          <p className="text-ink">{r.advice}</p>
          <div className="rounded-md border border-line bg-panel p-2 whitespace-pre-wrap text-ink">{r.message}</div>
          <div className="flex gap-1.5">
            <Button type="button" className="h-7 px-2.5 text-[12px]" onClick={usar}>Usar no campo</Button>
            <Button type="button" variant="ghost" className="h-7 px-2.5 text-[12px]" loading={help.isPending} onClick={() => pedir()}>Outra sugestão</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Faixa abaixo do cabeçalho do chat: como a IA lê o cliente, o atendimento, a dica, a ajuda e a conferência do "comprou". */
export function FaixaVenda({ conversationId }: { conversationId: string }) {
  const { data } = useConversationSales(conversationId);
  const [ajuda, setAjuda] = useState(false);
  // sem resposta = recurso fora do plano ou conversa fora do alcance: nada aparece
  if (!data) return null;
  const s = data.signal;
  // conferência que pede atenção: a última, divergente e ainda sem revisão do gestor
  const alerta = data.checks.find((c) => c.verdict !== 'confirmed' && !c.reviewedAt);
  return (
    <div className="px-3 sm:px-4 py-1.5 border-b border-line bg-panel text-[12px] flex flex-wrap items-center gap-x-2 gap-y-1">
      {s && (
        <>
          <span className={cn('inline-flex items-center gap-1 font-semibold rounded-md px-1.5 py-0.5 shrink-0', TEMP[s.temperature].cls)} title={s.reason}>
            {TEMP[s.temperature].emoji} {SALES_TEMPERATURE_LABEL[s.temperature]}
          </span>
          <span className="text-ink font-medium shrink-0">{SALES_INTENT_LABEL[s.intent]}</span>
          {s.stage && <span className="text-muted shrink-0">· Etapa: {SALES_STAGE_LABEL[s.stage]}</span>}
          {s.objection && <span className="text-muted shrink-0">· Objeção: {SALES_OBJECTION_LABEL[s.objection]}</span>}
          {s.profile && <span className="text-muted shrink-0">· {SALES_PROFILE_LABEL[s.profile]}</span>}
        </>
      )}
      {!ajuda && (
        <button type="button" onClick={() => setAjuda(true)} title="A IA diz o que fazer agora e escreve a mensagem para você revisar"
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-accent/30 px-1.5 py-0.5 text-accent hover:bg-accent-soft shrink-0">
          <LifeBuoy size={12} /> Pedir ajuda
        </button>
      )}
      {s?.tip && (
        <span className="inline-flex items-start gap-1 text-accent-ink min-w-0 basis-full" title={s.reason}>
          <Lightbulb size={13} className="shrink-0 mt-px" /><span className="min-w-0">{s.tip}</span>
        </span>
      )}
      {s && <Atendimento s={s} />}
      {ajuda && <PedirAjuda conversationId={conversationId} onClose={() => setAjuda(false)} />}
      {alerta && (
        <span className="inline-flex items-start gap-1 text-warn-ink basis-full" title={alerta.evidence ? `Trecho: "${alerta.evidence}"` : undefined}>
          <ShieldAlert size={13} className="shrink-0 mt-px" />
          <span className="min-w-0"><b>{SALE_VERDICT_LABEL[alerta.verdict]}</b> no encerramento de {new Date(alerta.closedAt).toLocaleDateString('pt-BR')}: {alerta.reason}</span>
        </span>
      )}
    </div>
  );
}
