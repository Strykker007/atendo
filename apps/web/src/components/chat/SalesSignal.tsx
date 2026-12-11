'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Lightbulb, Loader2, MessageCircleQuestion, RefreshCw, SendHorizontal, ShieldAlert, X } from 'lucide-react';
import {
  SALES_INTENT_LABEL, SALES_OBJECTION_LABEL, SALES_PROFILE_LABEL, SALES_STAGE_LABEL, SALES_TEMPERATURE_LABEL, SALE_VERDICT_LABEL,
  SELLER_TALK, SELLER_TALK_LABEL, SELLER_TONE_LABEL,
  type SalesHelp, type SalesHelpTurn, type SalesSignal, type SalesTemperature, type SellerTone,
} from '@atendo/shared';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { useConversationSales, useHasFeature, useSalesContactOff, useSalesHelp, useSalesPending, useSalesSignals, useSalesUsage } from '@/lib/hooks';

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
    <span className="inline-flex items-center gap-1 shrink-0" title={`${SELLER_TALK_LABEL[s.sellerTalk]}${s.sellerTalkWhy ? `: ${s.sellerTalkWhy}` : ''} — medido nas suas últimas falas`}>
      <span className="inline-flex rounded overflow-hidden border border-line">
        {SELLER_TALK.map((k) => (
          <span key={k} className={cn('w-3.5 h-2', k === s.sellerTalk ? (k === 'balanced' ? 'bg-ok' : 'bg-warn') : 'bg-field')} />
        ))}
      </span>
      <span className={cn(s.sellerTalk === 'balanced' ? 'text-muted' : 'text-warn-ink')}>
        {SELLER_TALK_LABEL[s.sellerTalk]}{s.sellerTalkWhy && <span className="text-muted"> ({s.sellerTalkWhy})</span>}
      </span>
    </span>
  );
}

/** Como o vendedor está atendendo: tom, quanto fala, a maior espera e o ponto a melhorar. */
function Atendimento({ s }: { s: SalesSignal }) {
  if (!s.sellerTone && !s.sellerTalk && s.slowestReplyMin === null) return null;
  return (
    <div className="basis-full flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted shrink-0" title="Avaliado nas suas últimas falas: melhorou, a avaliação muda">Seu atendimento agora:</span>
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
function MensagemPronta({ texto, onUsar }: { texto: string; onUsar?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-line bg-panel p-2">
      <span className="flex-1 min-w-0 whitespace-pre-wrap text-ink">{texto}</span>
      <Button type="button" className="h-7 px-2.5 text-[12px] shrink-0" onClick={() => { usarNoCampo(texto); onUsar?.(); }}>Usar no campo</Button>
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {included > 0 ? (
        <span className="inline-flex items-center gap-1.5" title="Cada pergunta à IA gasta 1 interação do plano. A análise automática não gasta.">
          <span className="w-12 h-1.5 rounded bg-field overflow-hidden"><span className={cn('block h-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warn' : 'bg-ok')} style={{ width: `${pct}%` }} /></span>
          <span className="tnum">{used} de {included} interações{used >= included ? (overageAllowed ? ' · excedente na fatura' : ' · acabou, usa o saldo de IA') : ` · faltam ${included - used}`}</span>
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
type Troca = SalesHelpTurn & SalesHelp & { at: number };
/** conversa com a IA por atendimento: trocar de conversa e voltar não perde o que foi falado */
const conversas = new Map<string, Troca[]>();

/**
 * "Perguntar à IA": painel FLUTUANTE no canto (não empurra a conversa), com altura limitada.
 * Só a última resposta aparece inteira; as anteriores viram uma linha. Se a conversa andou depois
 * da resposta, avisa e oferece atualizar.
 */
function PerguntarIa({ conversationId, analiseEm, onClose }: { conversationId: string; analiseEm: string | null; onClose: () => void }) {
  const help = useSalesHelp();
  const [pergunta, setPergunta] = useState('');
  const [trocas, setTrocas] = useState<Troca[]>(() => conversas.get(conversationId) ?? []);
  const [abertaAntiga, setAbertaAntiga] = useState<number | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => { conversas.set(conversationId, trocas); fim.current?.scrollIntoView({ block: 'nearest' }); }, [conversationId, trocas]);
  useEffect(() => campo.current?.focus(), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const pedir = (q: string) => {
    const question = q.trim() || 'O que faço agora?';
    help.mutateAsync({ conversationId, question, history: trocas.map(({ question: qq, advice }) => ({ question: qq, advice })) })
      .then((r) => { setTrocas((t) => [...t, { question, ...r, at: Date.now() }]); setPergunta(''); setAbertaAntiga(null); })
      .catch(toast.err);
  };
  const ultima = trocas[trocas.length - 1];
  // a análise automática rodou depois da última resposta = chegou ou saiu mensagem nova
  const desatualizada = !!ultima && !!analiseEm && new Date(analiseEm).getTime() > ultima.at;

  return (
    <div role="dialog" aria-label="Perguntar à IA"
      className="absolute right-2 top-full mt-1 z-30 w-[min(26rem,calc(100%-1rem))] max-h-[min(60vh,30rem)] flex flex-col rounded-lg border border-line bg-panel shadow-xl text-[12px]">
      <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-line">
        <MessageCircleQuestion size={14} className="text-accent shrink-0" />
        <span className="font-semibold text-ink flex-1">Perguntar à IA</span>
        {trocas.length > 0 && <button type="button" className="text-[11px] text-muted hover:text-ink" onClick={() => setTrocas([])}>Recomeçar</button>}
        <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Fechar"><X size={14} /></button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2">
        {trocas.slice(0, -1).map((t, i) => (
          <div key={i}>
            <button type="button" onClick={() => setAbertaAntiga(abertaAntiga === i ? null : i)} className="w-full text-left text-muted hover:text-ink truncate">
              {abertaAntiga === i ? '▾' : '▸'} {t.question}
            </button>
            {abertaAntiga === i && <p className="text-ink pl-3 pt-1">{t.advice}</p>}
          </div>
        ))}
        {ultima ? (
          <div className="space-y-1.5">
            <div className="text-right"><span className="inline-block rounded-lg bg-accent text-white px-2 py-1 max-w-[85%] text-left">{ultima.question}</span></div>
            {desatualizada && (
              <div className="flex items-center gap-2 rounded-md bg-warn-soft text-warn-ink px-2 py-1">
                <span className="flex-1">A conversa andou depois desta resposta.</span>
                <button type="button" disabled={help.isPending} onClick={() => pedir(ultima.question)} className="inline-flex items-center gap-1 font-medium hover:underline disabled:opacity-50">
                  <RefreshCw size={11} /> Atualizar
                </button>
              </div>
            )}
            <p className="text-ink">{ultima.advice}</p>
            <MensagemPronta texto={ultima.message} onUsar={onClose} />
          </div>
        ) : (
          <p className="text-muted">Pergunte o que quiser sobre esta venda. A IA lê a conversa e responde o que fazer, com a mensagem pronta para você revisar.</p>
        )}
        <div ref={fim} />
      </div>
      <div className="border-t border-line px-2.5 py-2 space-y-1.5">
        <div className="flex gap-1 overflow-x-auto">
          {ATALHOS.map((a) => (
            <button key={a} type="button" disabled={help.isPending} onClick={() => pedir(a)}
              className="shrink-0 rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent disabled:opacity-50">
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
            placeholder={trocas.length ? 'Continue: "e se ele não quiser genérico?"' : 'Sua dúvida, ou use um atalho'}
            className="flex-1 min-w-0 h-8 rounded-md border border-line bg-panel px-2 text-[12px] text-ink outline-none focus:border-accent"
          />
          <Button type="submit" className="h-8 px-2.5" loading={help.isPending} icon={<SendHorizontal size={14} />} aria-label="Perguntar" />
        </form>
        <Consumo />
      </div>
    </div>
  );
}

const DETALHES_KEY = 'atendo:vendas-ia-detalhes';

/**
 * Faixa abaixo do cabeçalho do chat — UMA linha por padrão, para não tomar a conversa: temperatura,
 * etapa, "Analisando…", alerta de tom e o próximo passo resumido. "Detalhes" abre a mensagem pronta e
 * o atendimento (altura limitada, com rolagem). "Perguntar à IA" flutua por cima, no canto.
 */
export function FaixaVenda({ conversationId }: { conversationId: string }) {
  const { has } = useHasFeature('sales_ai');
  const { data } = useConversationSales(conversationId);
  const analisando = useSalesPending(conversationId).data;
  // cota do mês acabou e não há saldo: a análise automática parou (docs/ia-vendas.md#cota-e-saldo)
  const pausada = useSalesUsage().data?.analyses.paused;
  const agora = useAgora();
  const [ajuda, setAjuda] = useState(false);
  const [detalhes, setDetalhes] = useState(false);
  useEffect(() => setDetalhes(localStorage.getItem(DETALHES_KEY) === '1'), []);
  useEffect(() => setAjuda(false), [conversationId]);
  const alternarDetalhes = () => setDetalhes((d) => { localStorage.setItem(DETALHES_KEY, d ? '0' : '1'); return !d; });
  const naoVenda = useSalesContactOff();
  const marcar = (off: boolean) => naoVenda.mutateAsync({ conversationId, off }).then(
    () => toast.ok(off ? 'A IA de vendas não vai mais analisar este contato.' : 'A IA de vendas volta a analisar este contato na próxima mensagem dele.'),
    (e) => toast.err(e),
  );
  // recurso desligado (docs/ia-vendas.md: some por inteiro, nem a faixa vazia), sem resposta da API
  // ou conversa fora do alcance: nada aparece — nem a análise que ficou guardada na tela
  if (!has || !data || data.off) return null;
  // "Não é venda" (docs/ia-vendas.md#ligar-e-desligar): só a linha para religar
  if (data.contactOff) {
    return (
      <div className="border-b border-line bg-panel text-[12px] px-3 sm:px-4 h-8 flex items-center gap-2 text-muted">
        <span className="truncate">IA de vendas desligada para este contato (não é venda).</span>
        <button type="button" disabled={naoVenda.isPending} onClick={() => marcar(false)} className="shrink-0 text-accent-ink hover:underline disabled:opacity-60">Voltar a analisar</button>
      </div>
    );
  }
  const s = data.signal;
  // conferência que pede atenção: a última, divergente e ainda sem revisão do gestor
  const alerta = data.checks.find((c) => c.verdict !== 'confirmed' && !c.reviewedAt);
  const temDetalhe = !!(s?.tip || s?.suggestedReply || s?.sellerTone || s?.sellerTalk || alerta);
  return (
    <div className="relative border-b border-line bg-panel text-[12px]">
      <div className="px-3 sm:px-4 h-8 flex items-center gap-2 min-w-0">
        {s ? (
          <>
            <span className={cn('inline-flex items-center gap-1 font-semibold rounded-md px-1.5 py-0.5 shrink-0', TEMP[s.temperature].cls)} title={resumo(s)}>
              {TEMP[s.temperature].emoji} {SALES_TEMPERATURE_LABEL[s.temperature]}
            </span>
            <span className="text-ink font-medium shrink-0 hidden md:inline">{SALES_INTENT_LABEL[s.intent]}</span>
            {s.stage && <span className="text-muted shrink-0 hidden sm:inline">· {SALES_STAGE_LABEL[s.stage]}</span>}
            {s.sellerTone && s.sellerTone !== 'cordial' && (
              <span className={cn('rounded-md px-1.5 py-0.5 font-semibold shrink-0', TOM[s.sellerTone])} title={s.sellerNote ?? undefined}>{SELLER_TONE_LABEL[s.sellerTone]}</span>
            )}
            {alerta && <ShieldAlert size={13} className="text-warn-ink shrink-0" aria-label={SALE_VERDICT_LABEL[alerta.verdict]} />}
          </>
        ) : <span className="text-muted truncate">IA de vendas: analisa depois das primeiras mensagens</span>}
        {pausada ? (
          <span className="text-[11px] text-warn-ink shrink-0" title="As análises automáticas incluídas no plano acabaram e não há saldo de IA. Quem administra a conta pode comprar saldo em Plano e uso.">
            · Análise automática pausada (cota do mês)
          </span>
        ) : (
          <span className="text-[11px] text-muted shrink-0 inline-flex items-center gap-1" title="A IA analisa sozinha quando o cliente escreve; a sua fala atualiza o termômetro na hora">
            {analisando ? <><Loader2 size={11} className="animate-spin" /> Analisando…</> : s && ha(s.updatedAt, agora)}
          </span>
        )}
        {/* próximo passo resumido: ocupa o que sobra da linha, o texto inteiro fica em "Detalhes" */}
        <button type="button" onClick={temDetalhe ? alternarDetalhes : undefined}
          className={cn('flex-1 min-w-0 flex items-center gap-1 text-accent-ink text-left', !temDetalhe && 'cursor-default')} title={s?.tip ?? undefined}>
          {/* aberto, a dica aparece inteira em Detalhes: aqui some para não repetir */}
          {s?.tip && !detalhes && <><Lightbulb size={12} className="shrink-0" /><span className="truncate hidden sm:inline">{s.tip}</span></>}
        </button>
        {temDetalhe && (
          <button type="button" onClick={alternarDetalhes} className="shrink-0 inline-flex items-center gap-0.5 text-muted hover:text-ink" aria-expanded={detalhes}>
            {s?.suggestedReply && !detalhes ? 'Mensagem pronta' : 'Detalhes'} {detalhes ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
        <button type="button" onClick={() => setAjuda((a) => !a)} aria-expanded={ajuda}
          title="Tire uma dúvida com a IA sobre esta venda: ela responde o que fazer e escreve a mensagem"
          className={cn('shrink-0 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium', ajuda ? 'border-accent bg-accent text-white' : 'border-accent/40 bg-accent-soft text-accent hover:border-accent')}>
          <MessageCircleQuestion size={13} /> <span className="hidden sm:inline">Perguntar à IA</span>
        </button>
        <button type="button" disabled={naoVenda.isPending} onClick={() => marcar(true)}
          title="Não é venda (suporte, cobrança, atendimento): a IA para de analisar este contato, agora e nas próximas conversas"
          aria-label="Não é venda: parar de analisar este contato"
          className="shrink-0 inline-flex items-center gap-0.5 text-muted hover:text-ink disabled:opacity-60">
          <X size={13} /><span className="hidden lg:inline">Não é venda</span>
        </button>
      </div>
      {detalhes && temDetalhe && (
        <div className="px-3 sm:px-4 pb-2 space-y-1.5 max-h-44 overflow-y-auto">
          {s?.tip && <p className="flex items-start gap-1 text-accent-ink"><Lightbulb size={13} className="shrink-0 mt-px" /><span><b>Próximo passo:</b> {s.tip}</span></p>}
          {s?.suggestedReply && <MensagemPronta texto={s.suggestedReply} />}
          {s && <Atendimento s={s} />}
          {alerta && (
            <p className="flex items-start gap-1 text-warn-ink" title={alerta.evidence ? `Trecho: "${alerta.evidence}"` : undefined}>
              <ShieldAlert size={13} className="shrink-0 mt-px" />
              <span><b>{SALE_VERDICT_LABEL[alerta.verdict]}</b> no encerramento de {new Date(alerta.closedAt).toLocaleDateString('pt-BR')}: {alerta.reason}</span>
            </p>
          )}
        </div>
      )}
      {ajuda && <PerguntarIa key={conversationId} conversationId={conversationId} analiseEm={s?.updatedAt ?? null} onClose={() => setAjuda(false)} />}
    </div>
  );
}
