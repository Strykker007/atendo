'use client';
import { useEffect, useRef, useState } from 'react';
import { Lightbulb, Loader2, MessageCircleQuestion, SendHorizontal, ShieldAlert, X } from 'lucide-react';
import {
  SALES_INTENT_LABEL, SALES_OBJECTION_LABEL, SALES_PROFILE_LABEL, SALES_STAGE_LABEL, SALES_TEMPERATURE_LABEL, SALE_VERDICT_LABEL,
  SELLER_TALK, SELLER_TALK_LABEL, SELLER_TONE_LABEL,
  type SalesHelp, type SalesHelpTurn, type SalesSignal, type SalesTemperature, type SellerTone,
} from '@atendo/shared';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { useConversationSales, useHasFeature, useSalesHelp, useSalesPending, useSalesSignals, useSalesUsage } from '@/lib/hooks';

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
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
  const { has } = useHasFeature('sales_ai');
  const s = useSalesSignals().data?.get(conversationId);
  // recurso desligado: nada aparece, nem o que ficou guardado na tela
  if (!has || !s || s.temperature === 'cold') return null;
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

/** Põe o texto no campo de mensagem (ChatPane escuta): o vendedor revisa e envia. Nada sai sozinho. */
const usarNoCampo = (texto: string) => window.dispatchEvent(new CustomEvent('atendo:insert-text', { detail: texto }));

/** Mensagem pronta + "Usar no campo". */
function MensagemPronta({ texto }: { texto: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-line bg-panel p-2">
      <span className="flex-1 min-w-0 whitespace-pre-wrap text-ink">{texto}</span>
      <Button type="button" className="h-7 px-2.5 text-[12px] shrink-0" onClick={() => usarNoCampo(texto)}>Usar no campo</Button>
    </div>
  );
}

/** "há 20 s" — mostra que a análise é viva */
function useAgora() {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 10_000); return () => clearInterval(t); }, []);
  return agora;
}
const ha = (iso: string, agora: number) => {
  const s = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 1000));
  return s < 60 ? 'agora' : s < 3600 ? `há ${Math.floor(s / 60)} min` : `há ${Math.floor(s / 3600)} h`;
};

/** Medidor do mês: interações (o "Perguntar à IA" gasta delas); gestor vê também o gasto contra o teto. */
function Consumo() {
  const { data: u } = useSalesUsage();
  if (!u) return null;
  const { used, included, overageAllowed } = u.interactions;
  const pct = included ? Math.min(100, Math.round((used / included) * 100)) : 0;
  const capPct = u.costCapBrl ? Math.min(100, Math.round(((u.costBrl ?? 0) / u.costCapBrl) * 100)) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted pt-1 border-t border-line/60">
      {included > 0 ? (
        <span className="inline-flex items-center gap-1.5" title="Cada pergunta à IA gasta 1 interação do plano. A análise automática não gasta.">
          <span className="w-16 h-1.5 rounded bg-field overflow-hidden"><span className={cn('block h-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warn' : 'bg-ok')} style={{ width: `${pct}%` }} /></span>
          <span className="tnum">{used} de {included} interações no mês{used >= included ? (overageAllowed ? ' · excedente na fatura' : ' · acabou') : ` · faltam ${included - used}`}</span>
        </span>
      ) : <span>Interações de IA no mês: <span className="tnum">{used}</span></span>}
      {u.costBrl !== undefined && (
        <span className="tnum" title="Gasto real com IA no mês (todos os recursos), contra o teto do plano">
          Gasto: {brl(u.costBrl)}{u.costCapBrl ? ` de ${brl(u.costCapBrl)} (${capPct}%)` : ''}
        </span>
      )}
    </div>
  );
}

const ATALHOS = ['O que respondo agora?', 'Como fecho a venda?', 'O cliente achou caro', 'O cliente sumiu'];
/** conversa com a IA por atendimento: trocar de conversa e voltar não perde o que foi falado */
const conversas = new Map<string, (SalesHelpTurn & SalesHelp)[]>();

/** "Perguntar à IA": conversa que continua — cada resposta traz o conselho e a mensagem pronta. */
function PerguntarIa({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const help = useSalesHelp();
  const [pergunta, setPergunta] = useState('');
  const [trocas, setTrocas] = useState(() => conversas.get(conversationId) ?? []);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => { conversas.set(conversationId, trocas); fim.current?.scrollIntoView({ block: 'nearest' }); }, [conversationId, trocas]);
  useEffect(() => campo.current?.focus(), []);

  const pedir = (q: string) => {
    const question = q.trim() || 'O que faço agora?';
    help.mutateAsync({ conversationId, question, history: trocas.map(({ question: qq, advice }) => ({ question: qq, advice })) })
      .then((r) => { setTrocas((t) => [...t, { question, ...r }]); setPergunta(''); })
      .catch(toast.err);
  };

  return (
    <div className="basis-full rounded-lg border border-accent/30 bg-accent-soft/40 p-2 space-y-2">
      <div className="flex items-center gap-2">
        <MessageCircleQuestion size={14} className="text-accent shrink-0" />
        <span className="font-semibold text-ink flex-1">Perguntar à IA sobre esta venda</span>
        {trocas.length > 0 && <button type="button" className="text-[11px] text-muted hover:text-ink" onClick={() => setTrocas([])}>Recomeçar</button>}
        <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Fechar"><X size={14} /></button>
      </div>
      {trocas.length > 0 && (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {trocas.map((t, i) => (
            <div key={i} className="space-y-1">
              <div className="text-right"><span className="inline-block rounded-lg bg-accent text-white px-2 py-1 max-w-[85%] text-left">{t.question}</span></div>
              <p className="text-ink">{t.advice}</p>
              <MensagemPronta texto={t.message} />
            </div>
          ))}
          <div ref={fim} />
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        {ATALHOS.map((a) => (
          <button key={a} type="button" disabled={help.isPending} onClick={() => pedir(a)}
            className="rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent disabled:opacity-50">
            {a}
          </button>
        ))}
      </div>
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); pedir(pergunta); }}>
        <input
          ref={campo}
          value={pergunta}
          onChange={(e) => setPergunta(e.target.value)}
          maxLength={300}
          placeholder={trocas.length ? 'Continue: "e se ele não quiser genérico?"' : 'Escreva sua dúvida ou use um atalho acima'}
          className="flex-1 min-w-0 h-8 rounded-md border border-line bg-panel px-2 text-[12px] text-ink outline-none focus:border-accent"
        />
        <Button type="submit" className="h-8 px-2.5" loading={help.isPending} icon={<SendHorizontal size={14} />} aria-label="Perguntar" />
      </form>
      <Consumo />
    </div>
  );
}

/**
 * Faixa abaixo do cabeçalho do chat: como a IA lê o cliente (ao vivo), o próximo passo com a mensagem
 * pronta, o atendimento do vendedor, o "Perguntar à IA" e a conferência do "comprou".
 */
export function FaixaVenda({ conversationId }: { conversationId: string }) {
  const { has } = useHasFeature('sales_ai');
  const { data } = useConversationSales(conversationId);
  const analisando = useSalesPending(conversationId).data;
  const agora = useAgora();
  const [ajuda, setAjuda] = useState(false);
  useEffect(() => setAjuda(conversas.get(conversationId)?.length ? true : false), [conversationId]);
  // recurso desligado (docs/ia-vendas.md: some por inteiro, nem a faixa vazia), sem resposta da API
  // ou conversa fora do alcance: nada aparece — nem a análise que ficou guardada na tela
  if (!has || !data) return null;
  const s = data.signal;
  // conferência que pede atenção: a última, divergente e ainda sem revisão do gestor
  const alerta = data.checks.find((c) => c.verdict !== 'confirmed' && !c.reviewedAt);
  return (
    <div className="px-3 sm:px-4 py-1.5 border-b border-line bg-panel text-[12px] flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {s ? (
        <>
          <span className={cn('inline-flex items-center gap-1 font-semibold rounded-md px-1.5 py-0.5 shrink-0', TEMP[s.temperature].cls)} title={s.reason}>
            {TEMP[s.temperature].emoji} {SALES_TEMPERATURE_LABEL[s.temperature]}
          </span>
          <span className="text-ink font-medium shrink-0">{SALES_INTENT_LABEL[s.intent]}</span>
          {s.stage && <span className="text-muted shrink-0">· Etapa: {SALES_STAGE_LABEL[s.stage]}</span>}
          {s.objection && <span className="text-muted shrink-0">· Objeção: {SALES_OBJECTION_LABEL[s.objection]}</span>}
          {s.profile && <span className="text-muted shrink-0">· {SALES_PROFILE_LABEL[s.profile]}</span>}
        </>
      ) : <span className="text-muted">IA de vendas: a análise aparece depois das primeiras mensagens.</span>}
      <span className="text-[11px] text-muted shrink-0 inline-flex items-center gap-1" title="A IA analisa sozinha a cada mensagem, do cliente ou sua, alguns segundos depois da última">
        {analisando ? <><Loader2 size={11} className="animate-spin" /> Analisando…</> : s && `· ${ha(s.updatedAt, agora)}`}
      </span>
      {!ajuda && (
        <button type="button" onClick={() => setAjuda(true)} title="Tire uma dúvida com a IA sobre esta venda: ela responde o que fazer e escreve a mensagem"
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent-soft px-2 py-0.5 font-medium text-accent hover:border-accent shrink-0">
          <MessageCircleQuestion size={13} /> Perguntar à IA
        </button>
      )}
      {s?.tip && (
        <div className="basis-full space-y-1">
          <span className="flex items-start gap-1 text-accent-ink" title={s.reason}>
            <Lightbulb size={13} className="shrink-0 mt-px" /><span className="min-w-0"><b>Próximo passo:</b> {s.tip}</span>
          </span>
          {s.suggestedReply && <MensagemPronta texto={s.suggestedReply} />}
        </div>
      )}
      {s && <Atendimento s={s} />}
      {ajuda && <PerguntarIa key={conversationId} conversationId={conversationId} onClose={() => setAjuda(false)} />}
      {alerta && (
        <span className="inline-flex items-start gap-1 text-warn-ink basis-full" title={alerta.evidence ? `Trecho: "${alerta.evidence}"` : undefined}>
          <ShieldAlert size={13} className="shrink-0 mt-px" />
          <span className="min-w-0"><b>{SALE_VERDICT_LABEL[alerta.verdict]}</b> no encerramento de {new Date(alerta.closedAt).toLocaleDateString('pt-BR')}: {alerta.reason}</span>
        </span>
      )}
    </div>
  );
}
