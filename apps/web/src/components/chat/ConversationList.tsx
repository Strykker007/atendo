'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, ChevronDown, ChevronRight, CheckSquare, Square, X, Clock, SlidersHorizontal, Star, BotOff, MessageSquarePlus, Users, MoreVertical, MailOpen, Mail, Volume2, VolumeX, Smartphone, BellOff, Bell, Lock } from 'lucide-react';
import type { ConversationStatus } from '@atendo/shared';
import { cn, readableColor } from '@/lib/utils';
import { useUI } from '@/lib/store';
import { QueueBar } from '@/components/queue/Queue';
import { useCloseReasons, useOutcomeLabels, useMarkRead, useMarkUnread, useConversation, useConversations, useOlderConversations, useConversationCounts, useNumbers, useTags, useMe, useAgents, useDepartments, useVocab, botPaused, type Conversation, type OrdemConversas } from '@/lib/hooks';
import { DepartmentBadge } from './DepartmentBadge';
import { ExemptConfirm, useExemptShortcut } from './ExemptConfirm';
import { Avatar } from './Avatar';
import { LastPreview } from './LastPreview';
import { TagPicker } from './TagPicker';
import { LastCloseInline } from './LastClose';
import { SeloVenda } from './SalesSignal';
import { OriginBadge, ORIGIN_META } from './OriginBadge';
import { ChannelBadge, channelColor } from './ChannelBadge';
import type { ConversationOrigin } from '@/lib/hooks';
import { SkeletonConversations } from '@/components/ui/Skeleton';
import { BulkCloseModal } from './BulkCloseModal';
import { NewConversationModal } from './NewConversationModal';
import { NumberFilter, useDefaultNumbers } from './NumberFilter';
import { Button } from '@/components/ui/Button';
import { usePersistedState } from '@/lib/persisted';
import { isFreeChat, isFreeMode, useCan, usePendingNotes } from '@/lib/hooks';
import { formatPhone } from '@/components/ui/PhoneInput';

/** Semáforo: cada status tem cor (texto/faixa) e fundo suave. */
export const STATUS_META: Record<ConversationStatus, { label: string; short: string; color: string; soft: string; bar: string }> = {
  waiting: { label: 'Aguardando atendimento', short: 'Aguardando', color: 'text-wait', soft: 'bg-wait-soft', bar: 'bg-wait' },
  in_progress: { label: 'Em atendimento', short: 'Atendendo', color: 'text-prog', soft: 'bg-prog-soft', bar: 'bg-prog' },
  closed: { label: 'Encerrado', short: 'Encerrado', color: 'text-done', soft: 'bg-done-soft', bar: 'bg-done' },
};
// padrão de mercado: o que está comigo primeiro, depois a fila, depois o histórico
const ORDER: ConversationStatus[] = ['in_progress', 'waiting', 'closed'];
/** "Livres": contatos isentos de ticket (docs/contatos-isentos.md) — atalho nos filtros, não aba */
const FREE_META = { label: 'Livres (sem ticket)', short: 'Livres', color: 'text-muted', soft: 'bg-field', bar: 'bg-faint' };

/**
 * Relógio da lista: um intervalo só, no pai, em vez de um por linha.
 *
 * Sem isto o selo de espera congela no valor que tinha quando a lista chegou — o painel fica
 * aberto o dia inteiro, e "5min" ainda apareceria duas horas depois, que é pior do que não
 * mostrar nada.
 */
export function useMinuto() {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return agora;
}

export function ConversationList() {
  const { companyId, numberIds, departmentId, setDepartment, status, setStatus, tagIds, setTags, origin, setOrigin, assigneeId, setAssignee, conversationId, setConversation, groupByAssignee, toggleGroupByAssignee, soundMuted, setSoundMuted, closeFilter, setCloseFilter, onlyTickets, setOnlyTickets } = useUI();
  const motivos = useCloseReasons();
  const labels = useOutcomeLabels();
  // motivo filtrado: aparece como etiqueta em cada conversa (todas foram encerradas por ele)
  const motivoFiltrado = closeFilter.reasonId ? motivos.data?.find((r) => r.id === closeFilter.reasonId) ?? null : null;
  const me = useMe();
  // quem vê a fila da equipe é decidido pela PERMISSÃO, não pelo papel: é isso que permite um
  // "atendente líder" enxergar a equipe, e um gerente com o acesso retirado deixar de ver
  const isAdmin = useCan('conversations.view_all');
  const agents = useAgents();
  const [search, setSearch] = useState('');
  const vocab = useVocab();
  const numbers = useNumbers();
  // filtro de números padrão de quem entrou (docs/18-perfis-de-acesso.md#número-padrão)
  useDefaultNumbers();
  const tags = useTags();
  const departments = useDepartments();
  // desativado sai do seletor, a não ser que seja o filtro atual (senão o select ficaria vazio)
  const deptOptions = (departments.data ?? []).filter((d) => d.isActive || d.id === departmentId);
  const counts = useConversationCounts(numberIds, departmentId, onlyTickets && status !== 'free');
  const agora = useMinuto();
  /**
   * Filtros escondidos atrás do ícone.
   *
   * Busca e os três status são o que se usa o tempo todo; tag, origem, ordem e atendente são
   * ajuste ocasional e ocupavam quatro faixas fixas no alto da lista — espaço que a fila de
   * conversas precisa mais. O ponto no ícone avisa quando há filtro ligado, senão esconder
   * vira armadilha: a lista some e ninguém lembra por quê.
   */
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [ordem, setOrdem] = usePersistedState<OrdemConversas>('ordem-conversas', 'recent');
  const [selecionando, setSelecionando] = useState(false);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [encerrando, setEncerrando] = useState(false);
  const [iniciando, setIniciando] = useState(false);
  // ticket: Todos | Gera (só quem abre atendimento) | Não gera ("Livres": contatos isentos, em qualquer status)
  const filtroTicket = status === 'free' ? 'no' : onlyTickets ? 'yes' : 'all';
  const escolherTicket = (t: 'all' | 'yes' | 'no') => {
    setOnlyTickets(t === 'yes');
    if (t === 'no') setStatus('free');
    else if (status === 'free') setStatus('in_progress');
  };
  const abaMeta = status === 'free' ? FREE_META : STATUS_META[status];
  // com texto na busca, procura em TODAS as abas: ninguém precisa saber se o contato está
  // aguardando, em atendimento ou encerrado para achá-lo (cada card mostra onde ele está)
  const buscaGeral = !!search.trim();
  const filtroLista = { status, numberIds, departmentId, tagIds, origin, sort: status === 'closed' ? 'recent' as const : ordem, search: search || undefined, everywhere: buscaGeral || undefined, assigneeId: isAdmin && assigneeId ? (assigneeId === 'me' ? me.data?.id : assigneeId) : undefined, closeReasonId: closeFilter.reasonId, lastOutcome: closeFilter.outcome, onlyTickets };
  const conversations = useConversations(filtroLista);
  // rolou até o fim: páginas seguintes (a primeira é a que o tempo real atualiza)
  const anteriores = useOlderConversations(filtroLista, conversations.data);
  const fimDaLista = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = fimDaLista.current;
    if (!el || !anteriores.temMais) return;
    // margem: começa a buscar antes de a pessoa bater no fim
    const obs = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) void anteriores.carregar(); }, { rootMargin: '300px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [anteriores.temMais, anteriores.carregar]);
  // com uma empresa escolhida no menu, o seletor oferece só os números dela (docs/empresas.md)
  // departamento escolhido: o seletor de números mostra os números desse departamento e os sem
  // departamento (docs/departamentos.md#departamento-do-número) — os dois filtros andam juntos
  const numerosDaEmpresa = (numbers.data ?? []).filter((n) => (!companyId || n.companyId === companyId) && (!departmentId || departmentId === 'none' || !n.defaultDepartmentId || n.defaultDepartmentId === departmentId));
  const { setNumbers } = useUI();
  // Só números em modo livre na tela (docs/contatos-isentos.md#modo-do-número): não há fila, então
  // somem as abas Aguardando/Atendendo/Encerrado e a lista mostra todas as conversas desses números.
  // As abas voltam quando entra na visão algum número que trabalha com fila.
  const numerosEmVista = numberIds.length ? numerosDaEmpresa.filter((n) => numberIds.includes(n.id)) : numerosDaEmpresa;
  const soLivres = numerosEmVista.length > 0 && numerosEmVista.every((n) => isFreeMode(n.attendanceMode));
  const livrePeloNumero = useRef(false);
  useEffect(() => {
    if (soLivres && status !== 'free') { livrePeloNumero.current = true; setStatus('free'); }
    else if (!soLivres && livrePeloNumero.current) { livrePeloNumero.current = false; if (status === 'free') setStatus('in_progress'); }
  }, [soLivres, status, setStatus]);
  useEffect(() => {
    if (!numbers.data || !numberIds.length) return;
    const ok = numberIds.filter((id) => numerosDaEmpresa.some((n) => n.id === id));
    // número de outro departamento no filtro = lista vazia sem motivo aparente: sai do filtro
    if (ok.length !== numberIds.length) setNumbers(ok);
  }, [departmentId, numbers.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // seções do modo agrupado que a pessoa recolheu (chave = id do atendente ou FILA)
  const [recolhidos, setRecolhidos] = usePersistedState<string[]>('grupos-recolhidos', []);
  const filtrosAtivos = (tagIds.length ? 1 : 0) + (origin ? 1 : 0) + (assigneeId ? 1 : 0) + (ordem !== 'recent' ? 1 : 0) + (closeFilter.outcome || closeFilter.reasonId ? 1 : 0) + (filtroTicket !== 'all' ? 1 : 0);

  const visiveis = useMemo(() => [...(conversations.data ?? []), ...anteriores.itens], [conversations.data, anteriores.itens]);

  // A conversa aberta não some da lista quando deixa de casar com o filtro (respondeu uma de
  // "Aguardando" e ela foi para "Em atendimento"): fica fixada no topo até trocar de conversa
  // ou de filtro. O resto da lista continua a do filtro — trocar de aba sozinho era o que fazia
  // a lista inteira "sumir" depois de responder.
  const aberta = useConversation(conversationId).data;
  const [fixada, setFixada] = useState<Conversation | null>(null);
  useEffect(() => { setFixada(null); }, [status, numberIds, departmentId, origin, assigneeId, tagIds, search, ordem]);
  useEffect(() => {
    const c = conversations.data?.find((x) => x.id === conversationId);
    if (c) setFixada(c);
  }, [conversations.data, conversationId]);
  const fixadaAtual = fixada && fixada.id === conversationId && conversations.data && !conversations.data.some((c) => c.id === fixada.id)
    ? { ...fixada, ...(aberta?.id === fixada.id ? aberta : {}) }
    : null;
  // encerrada não fica fixada fora de "Encerradas": encerrar é sair da fila, não uma resposta
  // que muda de aba — senão ela seguia em "Em atendimento" até trocar de conversa ou dar F5
  // livre (grupo, isenta antiga sem dono) fica também em "Atendendo" (junto da fila, com o selo Livre);
  // contato isento comum segue as abas como qualquer conversa
  const fixadaFora = fixadaAtual && !buscaGeral && !(fixadaAtual.status === 'closed' && status !== 'closed') && (status === 'free' ? !!fixadaAtual.ticketExempt : !isFreeChat(fixadaAtual) || status === 'in_progress') ? fixadaAtual : null;
  const linhas = fixadaFora ? [fixadaFora, ...visiveis] : visiveis;
  // trocar de filtro limpa a seleção: encerrar em massa o que saiu da tela seria fechar no
  // escuro, e é exatamente o tipo de erro que não dá para desfazer em trinta conversas
  useEffect(() => { setMarcados([]); setSelecionando(false); }, [status, numberIds, departmentId, origin, assigneeId]);
  // "Sem consultor" só existe em Encerradas: em "Atendendo" toda conversa tem dono
  useEffect(() => { if (assigneeId === 'none' && status !== 'closed') setAssignee(null); }, [assigneeId, status, setAssignee]);
  // filtro guardado de um departamento que foi excluído: volta para "todos" em vez de lista vazia
  useEffect(() => {
    if (departmentId && departmentId !== 'none' && departments.data && !departments.data.some((d) => d.id === departmentId)) setDepartment(null);
  }, [departmentId, departments.data, setDepartment]);
  const marcadosVisiveis = marcados.filter((id) => visiveis.some((c) => c.id === id));
  const todosMarcados = visiveis.length > 0 && marcadosVisiveis.length === visiveis.length;
  const alternar = (id: string) => setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  function sair() { setSelecionando(false); setMarcados([]); }

  return (
    <>
      {/* Seletor de número (perfil): primeiro escolhe o número, depois vê as conversas dele.
          Departamento ao lado, só quando o cliente tem algum cadastrado */}
      <div className="h-12 px-2.5 flex items-center gap-1.5 border-b border-line">
        <NumberFilter options={numerosDaEmpresa} />
        {(deptOptions.length > 0 || departmentId) && (
          <div className="relative w-[42%] shrink-0">
            <select
              value={departmentId ?? ''}
              onChange={(e) => setDepartment(e.target.value || null)}
              title="Filtrar por departamento"
              className={cn('w-full appearance-none rounded-lg bg-field text-ink pl-2.5 pr-6 py-1.5 text-[12px] font-semibold truncate focus:outline-none focus:ring-2 focus:ring-accent/40', departmentId && 'ring-1 ring-accent')}
            >
              <option value="">Todos os departamentos</option>
              {deptOptions.map((d) => <option key={d.id} value={d.id}>{d.name}{d.isActive ? '' : ' (desativado)'}</option>)}
              <option value="none">Sem departamento</option>
            </select>
            <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none" />
          </div>
        )}
      </div>

      {/* fila de atendimento (só com a distribuição automática ligada) */}
      <QueueBar />

      {/* Filtro principal com contadores, na largura toda: dividindo a linha com os ícones, as
          abas ficavam espremidas na coluna de 320px (navegador menor) */}
      <div className="px-2.5 pt-2">
        {/* gap entre as abas e altura maior: coladas, as três pareciam um bloco só */}
        {!soLivres && (
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-field p-1 text-[11.5px] font-semibold">
          {ORDER.map((s) => {
            const m = STATUS_META[s];
            // respondida pelo celular sem dono conta como fila: alguém precisa assumir
            const n = counts.data?.[s];
            const on = status === s;
            // mesmo rótulo para todos os perfis (atendente comum continua vendo só as dele)
            return (
              <button key={s} onClick={() => setStatus(s)} title={m.label} className={cn('min-w-0 rounded-md py-1.5 px-1 transition-colors flex items-center justify-center gap-1', on ? 'bg-side text-white shadow-sm' : 'text-muted hover:text-ink hover:bg-panel/60')}>
                <span className="truncate">{m.short}</span>
                {n !== undefined && <span className={cn('shrink-0 tnum text-[10px] font-bold rounded-full px-1.5 min-w-[18px]', on ? 'bg-white/20 text-white' : cn(m.soft, m.color))}>{n}</span>}
              </button>
            );
          })}
        </div>
        )}
        {soLivres && (
          <div className="flex items-center gap-2 rounded-lg bg-field px-2.5 py-1.5 text-[11.5px] text-muted">
            <span className="min-w-0 flex-1 truncate"><b className="text-ink">Todas as conversas</b> · sem fila: ninguém assume nem encerra</span>
            {counts.data?.free !== undefined && <span className="shrink-0 tnum text-[10px] font-bold">{counts.data.free}</span>}
          </div>
        )}
        {/* conversa livre aberta pelos filtros: diz onde a pessoa está e como volta para a fila */}
        {status === 'free' && !soLivres && (
          <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-field px-2.5 py-1.5 text-[11.5px] text-muted">
            <span className="min-w-0 flex-1 truncate"><b className="text-ink">Conversas livres</b> · contatos isentos de ticket</span>
            <button onClick={() => setStatus('in_progress')} className="shrink-0 font-semibold text-accent-ink hover:underline">Voltar à fila</button>
          </div>
        )}
      </div>

      {/* Busca sempre à vista; ao lado, nova conversa, filtros, agrupamento e som */}
      <div className="px-2.5 py-1.5 space-y-1.5 border-b border-line">
        <div className="flex items-center gap-1">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }} placeholder="Buscar contato em todas as abas" aria-label="Buscar contato ou telefone em todas as abas" title="Nome ou telefone, com ou sem acento — procura em Aguardando, Atendendo e Encerrado" className="w-full rounded-lg bg-field text-ink placeholder:text-faint pl-8 pr-7 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-accent/40" />
            {search && (
              <button type="button" onClick={() => setSearch('')} title="Limpar busca (Esc)" aria-label="Limpar busca" className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-faint hover:text-ink">
                <X size={14} />
              </button>
            )}
          </div>
          <button onClick={() => setIniciando(true)} title="Nova conversa" className="shrink-0 w-8 h-8 rounded-lg grid place-items-center text-faint hover:text-ink hover:bg-field">
            <MessageSquarePlus size={15} />
          </button>
          <button
            onClick={() => setFiltrosAbertos((v) => !v)}
            title={filtrosAtivos ? `${filtrosAtivos} filtro(s) ligado(s)` : 'Filtros'}
            className={cn('relative shrink-0 w-8 h-8 rounded-lg grid place-items-center', filtrosAbertos || filtrosAtivos ? 'bg-accent-soft text-accent-ink' : 'text-faint hover:text-ink hover:bg-field')}
          >
            <SlidersHorizontal size={15} />
            {filtrosAtivos > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-accent text-white text-[9px] font-bold grid place-items-center tnum">{filtrosAtivos}</span>}
          </button>
          <button
            onClick={toggleGroupByAssignee}
            title={groupByAssignee ? 'Agrupado por atendente — voltar à lista cronológica' : 'Agrupar por atendente'}
            aria-pressed={groupByAssignee}
            className={cn('shrink-0 w-8 h-8 rounded-lg grid place-items-center', groupByAssignee ? 'bg-accent-soft text-accent-ink ring-1 ring-accent' : 'text-faint hover:text-ink hover:bg-field')}
          >
            <Users size={15} />
          </button>
          {/* atalho do som de mensagem nova (o mesmo de Configurações → Notificações) */}
          <button
            onClick={() => setSoundMuted(!soundMuted)}
            title={soundMuted ? 'Som de mensagem nova desligado — clique para ligar' : 'Desligar o som de mensagem nova'}
            aria-label={soundMuted ? 'Ligar o som de mensagem nova' : 'Desligar o som de mensagem nova'}
            aria-pressed={soundMuted}
            className={cn('shrink-0 w-8 h-8 rounded-lg grid place-items-center', soundMuted ? 'bg-warn-soft text-warn-ink ring-1 ring-warn' : 'text-faint hover:text-ink hover:bg-field')}
          >
            {soundMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
        </div>
        {filtrosAbertos && (
        <>
        <TagPicker tags={tags.data ?? []} value={tagIds} onChange={setTags} placeholder="Filtrar por tag…" />
        {/* admin em "Encerradas": auditar o histórico por consultor — inclui quem saiu da equipe,
            porque o atendimento dele continua no histórico */}
        {isAdmin && status === 'closed' && (
          <select value={assigneeId ?? ''} onChange={(e) => setAssignee(e.target.value || null)} className="w-full rounded-lg bg-field text-ink px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-accent/40">
            <option value="">Todos os {vocab.pessoas}</option>
            <option value="me">Só as minhas</option>
            <option value="none">Sem {vocab.pessoa.toLowerCase()}</option>
            {agents.data?.filter((a) => a.id !== me.data?.id).map((a) => <option key={a.id} value={a.id}>{a.name}{a.isActive ? '' : ' (inativo)'}</option>)}
          </select>
        )}
        {/* admin em "Atendendo": escolher de quem ver */}
        {isAdmin && status === 'in_progress' && (
          <select value={assigneeId ?? ''} onChange={(e) => setAssignee(e.target.value || null)} className="w-full rounded-lg bg-field text-ink px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-accent/40">
            <option value="">Todos os atendentes ({counts.data?.in_progress_all ?? 0})</option>
            <option value="me">Só as minhas ({counts.data?.in_progress_mine ?? 0})</option>
            {agents.data?.filter((a) => a.id !== me.data?.id && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        {/* Ordem da fila. Em "Encerrado" não existe espera, então só aparece nos abertos. */}
        {status !== 'closed' && (
          <div className="flex gap-1">
            {([['recent', 'Mais recentes'], ['waiting', 'Esperando há mais tempo']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setOrdem(id)}
                className={cn('text-[10.5px] font-semibold px-2 py-0.5 rounded-md border transition-colors', ordem === id ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-field')}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* último encerramento (vale em todas as abas): resultado e motivo. Com motivo escolhido,
            cada conversa da lista mostra a etiqueta dele */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Último encerramento</div>
          <div className="flex flex-wrap gap-1">
            {([[null, 'Qualquer'], ['won', labels.won], ['lost', labels.lost]] as const).map(([o, l]) => (
              <button key={l} onClick={() => setCloseFilter({ outcome: o, reasonId: closeFilter.reasonId && o && !motivos.data?.some((r) => r.id === closeFilter.reasonId && (r.outcome === o || r.outcome === 'both')) ? null : closeFilter.reasonId })}
                className={cn('text-[10.5px] font-semibold px-2 py-0.5 rounded-md border transition-colors', closeFilter.outcome === o ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-field')}>{l}</button>
            ))}
          </div>
          <select value={closeFilter.reasonId ?? ''} onChange={(e) => setCloseFilter({ ...closeFilter, reasonId: e.target.value || null })} aria-label="Motivo do último encerramento"
            className={cn('w-full rounded-lg bg-field text-ink px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-accent/40', closeFilter.reasonId && 'ring-1 ring-accent')}>
            <option value="">Qualquer motivo</option>
            {(motivos.data ?? []).filter((r) => r.isActive && (!closeFilter.outcome || r.outcome === closeFilter.outcome || r.outcome === 'both')).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            {/* desativado some do encerramento, mas o histórico continua nele: precisa dar para filtrar */}
            {(motivos.data ?? []).some((r) => !r.isActive) && (
              <optgroup label="Desativados">
                {(motivos.data ?? []).filter((r) => !r.isActive && (!closeFilter.outcome || r.outcome === closeFilter.outcome || r.outcome === 'both')).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </optgroup>
            )}
          </select>
        </div>

        {/* origem do lead — chips pequenos, um clique liga/desliga. Sem venda (condomínio,
            escritório) não há anúncio nem campanha: os chips só confundiam */}
        {(vocab.vendas || origin) && <div className="flex flex-wrap gap-1">
          {(['ad', 'link', 'post', 'organic'] as ConversationOrigin[]).map((o) => (
            <button key={o} onClick={() => setOrigin(origin === o ? null : o)} className={cn('text-[10.5px] font-semibold px-2 py-0.5 rounded-md border transition-colors', origin === o ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-field')}>
              {ORIGIN_META[o].label}
            </button>
          ))}
        </div>}
        {/* ticket: quem abre atendimento, quem é isento (docs/contatos-isentos.md) ou todos */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Ticket</div>
          <div className="flex flex-wrap gap-1">
            {([['all', 'Todos'], ['yes', 'Gera ticket'], ['no', 'Não gera ticket']] as const).map(([t, l]) => (
              <button key={t} onClick={() => escolherTicket(t)}
                title={t === 'yes' ? 'Só contatos que abrem atendimento' : t === 'no' ? 'Contatos isentos de ticket (diretoria, fornecedores…), em qualquer status' : undefined}
                className={cn('inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-md border transition-colors', filtroTicket === t ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-field')}>
                {l}
                {t === 'no' && counts.data?.free !== undefined && <span className="tnum text-[10px] font-bold">{counts.data.free}</span>}
              </button>
            ))}
          </div>
        </div>
        {filtrosAtivos > 0 && (
          <button onClick={() => { setTags([]); setOrigin(null); setAssignee(null); setOrdem('recent'); setCloseFilter({ outcome: null, reasonId: null }); escolherTicket('all'); }} className="text-[11px] text-accent-ink hover:underline">
            Limpar filtros
          </button>
        )}
        </>
        )}
      </div>

      {/* Seleção em massa. Fora de "Encerrado" — ali não há o que encerrar. */}
      {status !== 'closed' && (
        <div className="px-2.5 py-1.5 border-b border-line">
          {!selecionando ? (
            <button
              onClick={() => setSelecionando(true)}
              disabled={visiveis.length === 0}
              className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted hover:text-ink disabled:opacity-40"
            >
              <CheckSquare size={14} /> Selecionar
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button onClick={() => setMarcados(todosMarcados ? [] : visiveis.map((c) => c.id))} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
                {todosMarcados ? <CheckSquare size={14} className="text-accent" /> : <Square size={14} className="text-faint" />}
                Todos ({visiveis.length})
              </button>
              <span className="tnum text-[11px] text-muted ml-auto">{marcadosVisiveis.length} marcado(s)</span>
              <Button
                onClick={() => setEncerrando(true)}
                disabled={marcadosVisiveis.length === 0}
                className="h-7 px-2.5 text-[11.5px]"
              >
                Encerrar
              </Button>
              <button onClick={sair} className="p-1 rounded-md text-faint hover:text-ink hover:bg-field" title="Sair da seleção"><X size={15} /></button>
            </div>
          )}
        </div>
      )}

      {/* Lista */}
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {conversations.isLoading && <SkeletonConversations />}
        {conversations.isFetching && !conversations.isLoading && <div className="h-0.5 bg-accent/40 animate-pulse" />}
        {conversations.data?.length === 0 && !fixadaFora && (
          <div className="p-8 text-center">
            <div className={cn('mx-auto w-10 h-10 rounded-full grid place-items-center mb-2', abaMeta.soft, abaMeta.color)}>0</div>
            <p className="text-sm text-muted">{buscaGeral ? <>Nenhum contato encontrado para <b className="text-ink">“{search.trim()}”</b> em nenhuma aba.</> : <>Nenhuma conversa em <b className="text-ink">{abaMeta.short.toLowerCase()}</b>.</>}</p>
          </div>
        )}
        {/* na aba Livres tudo é livre: a lista fica sem as seções extras */}
        {(buscaGeral ? [{ key: '', nome: '', itens: linhas, naoLidas: 0 }] : groupByAssignee ? agruparPorAtendente(linhas) : status === 'free' ? [{ key: '', nome: '', itens: linhas, naoLidas: 0 }] : separarSecoes(linhas)).map((g) => {
          const fechado = !!g.key && recolhidos.includes(g.key);
          return (
            <div key={g.key || 'lista'}>
              {g.key && (
                <button
                  onClick={() => setRecolhidos((r) => (r.includes(g.key) ? r.filter((k) => k !== g.key) : [...r, g.key]))}
                  aria-expanded={!fechado}
                  className="sticky top-0 z-[1] w-full flex items-center gap-1.5 px-2.5 py-1.5 bg-panel border-b border-line text-left hover:bg-field"
                >
                  {fechado ? <ChevronRight size={14} className="text-faint shrink-0" /> : <ChevronDown size={14} className="text-faint shrink-0" />}
                  <span className={cn('text-[12px] font-semibold truncate', g.key === FILA ? 'text-wait' : g.key === LIVRES ? 'text-muted' : 'text-ink')}>{g.nome}</span>
                  <span className="tnum text-[10px] font-bold rounded-full px-1.5 min-w-[18px] text-center bg-field text-muted shrink-0">{g.itens.length}</span>
                  {g.naoLidas > 0 && <span className="ml-auto tnum text-[10px] font-bold bg-accent text-white rounded-full px-1.5 py-0.5 min-w-[20px] text-center shrink-0" title="Mensagens não lidas">{g.naoLidas}</span>}
                </button>
              )}
              {!fechado && g.itens.map((c) => (
                <ConversationRow
                  key={c.id}
                  c={c}
                  encerramento={!buscaGeral && status === 'closed' ? 'lugar' : closeFilter.outcome || motivoFiltrado ? 'extra' : null}
                  mostrarStatus={buscaGeral}
                  active={c.id === conversationId}
                  onClick={() => (selecionando ? alternar(c.id) : setConversation(c.id))}
                  agora={agora}
                  selecionando={selecionando}
                  marcado={marcados.includes(c.id)}
                />
              ))}
            </div>
          );
        })}
        {/* sentinela da rolagem: perto do fim, busca a próxima página */}
        {anteriores.temMais && (
          <div ref={fimDaLista} className="py-3 text-center text-[11.5px] text-faint">
            {anteriores.carregando ? 'Carregando mais conversas…' : <button type="button" onClick={() => void anteriores.carregar()} className="hover:text-ink underline-offset-2 hover:underline">Carregar mais</button>}
          </div>
        )}
      </div>

      {encerrando && (
        <BulkCloseModal ids={marcadosVisiveis} onDone={sair} onClose={() => setEncerrando(false)} />
      )}
      {iniciando && <NewConversationModal onClose={() => setIniciando(false)} />}
    </>
  );
}

/** Chave da seção das conversas sem atendente (aguardando distribuição). */
const FILA = '__fila__';
/** Chave da seção das livres (grupos e isentos sem dono) que a aba Atendendo mostra junto. */
const LIVRES = '__livres__';
/** Seções que não são fila, na ordem em que aparecem no fim da lista. */
const SECOES_EXTRAS: { key: string; nome: string; de: (c: Conversation) => boolean }[] = [
  // livre não é fila nem tem dono: antes caía em "Sem atendente · Fila" e parecia gente esperando
  { key: LIVRES, nome: 'Grupos e conversas livres', de: isFreeChat },
  // respondida pelo celular NÃO sai da fila: escondida no fim, ficava sem ninguém assumir
];
const secaoExtra = (c: Conversation) => SECOES_EXTRAS.find((s) => s.de(c));

type Grupo = { key: string; nome: string; itens: Conversation[]; naoLidas: number };
const somaNaoLidas = (l: Conversation[]) => l.reduce((s, c) => s + c.unreadCount, 0);

/**
 * Lista comum: livres vão para uma seção no fim (recolhível), para o topo mostrar só o que é
 * atendimento de verdade. Sem nenhuma, a lista fica como sempre.
 */
function separarSecoes(lista: Conversation[]): Grupo[] {
  const extras = SECOES_EXTRAS.map((s) => ({ key: s.key, nome: s.nome, itens: lista.filter((c) => secaoExtra(c)?.key === s.key) })).filter((g) => g.itens.length);
  if (!extras.length) return [{ key: '', nome: '', itens: lista, naoLidas: 0 }];
  const resto = lista.filter((c) => !secaoExtra(c));
  return [...(resto.length ? [{ key: '', nome: '', itens: resto, naoLidas: 0 }] : []), ...extras.map((g) => ({ ...g, naoLidas: somaNaoLidas(g.itens) }))];
}

/**
 * Modo agrupado: uma seção por atendente responsável, em ordem alfabética, depois a fila (sem
 * atendente) e, por último, as livres. Dentro de cada seção a ordem é a
 * mesma da lista — o agrupamento não reordena, só separa; quem espera há mais tempo fica no topo.
 */
function agruparPorAtendente(lista: Conversation[]) {
  const grupos = new Map<string, Grupo>();
  for (const c of lista) {
    const extra = secaoExtra(c);
    const key = extra?.key ?? c.assignee?.id ?? FILA;
    const g = grupos.get(key) ?? { key, nome: extra?.nome ?? c.assignee?.name ?? 'Sem atendente · Fila', itens: [], naoLidas: 0 };
    g.itens.push(c);
    g.naoLidas += c.unreadCount;
    grupos.set(key, g);
  }
  const ordem = (k: string) => (k === FILA ? 1 : k === LIVRES ? 2 : 0);
  return [...grupos.values()].sort((a, b) => ordem(a.key) - ordem(b.key) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/**
 * `encerramento`: na aba Encerrado o resultado + motivo do último encerramento vai NO LUGAR das
 * tags (`lugar`); filtrando por resultado/motivo nas outras abas, vai junto delas (`extra`) — é o
 * que mostra que todas aquelas foram, por exemplo, "Não comprou · Achou caro".
 */
/** Pago neste atendimento (depois do último encerramento) e ainda não encerrado como venda */
function pagoNaConversa(c: Conversation) {
  const desde = c.lastClosedAt ? new Date(c.lastClosedAt).getTime() : 0;
  return (c.budgets ?? []).filter((b) => b.paidAt && new Date(b.paidAt).getTime() > desde).reduce((a, b) => a + Number(b.totalValue), 0);
}

function ConversationRow({ c, active, onClick, agora, selecionando, marcado, encerramento, mostrarStatus }: { c: Conversation; active: boolean; onClick: () => void; agora: number; selecionando: boolean; marcado: boolean; encerramento: 'lugar' | 'extra' | null; /** busca em todas as abas: diz em qual aba o contato está */ mostrarStatus?: boolean }) {
  const name = c.contact.name ?? formatPhone(c.contact.phone);
  const time = useMemo(() => (c.lastMessageAt ? formatTime(c.lastMessageAt) : ''), [c.lastMessageAt]);
  // livre (contato isento) em "Atendendo": cor e selo próprios, para não parecer atendimento
  const livre = isFreeChat(c);
  const m = livre ? FREE_META : STATUS_META[c.status];
  /** menu do card: clique direito no card ou os três pontos que aparecem no hover */
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // confirmação do atalho "Não abrir atendimento": fica no card porque o menu fecha ao clicar
  const [isentando, setIsentando] = useState(false);
  return (
    <div className="relative group" onContextMenu={(e) => { if (selecionando) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
    <button onClick={onClick} className={cn('relative w-full text-left pl-3.5 pr-2.5 py-2 flex gap-2.5 border-b border-line hover:bg-field transition-colors', active && !selecionando && 'bg-accent-soft hover:bg-accent-soft', selecionando && marcado && 'bg-accent-soft')}>
      {/* faixa de status (semáforo) */}
      <span className={cn('absolute left-0 top-0 bottom-0 w-[5px]', m.bar)} aria-hidden />
      {/* faixa do canal: na borda direita porque a esquerda já é do semáforo de status */}
      <span className="absolute right-0 top-0 bottom-0 w-1" style={{ background: channelColor(c.number.color) }} title={`Canal: ${c.number.label}`} aria-hidden />
      {selecionando && (
        <span className="self-center shrink-0">
          {marcado ? <CheckSquare size={18} className="text-accent" /> : <Square size={18} className="text-faint" />}
        </span>
      )}
      <Avatar name={name} phone={c.contact.phone} src={c.contact.avatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className={cn('text-[13px] truncate', c.unreadCount > 0 ? 'font-bold text-ink' : 'font-semibold text-ink')}>{botPaused(c) ? <span title="Fluxo pausado nesta conversa" className="mr-1 inline-flex align-[-1px] text-warn-ink"><BotOff size={12} /></span> : c.activeFlowRunId && <span title="Em automação" className="mr-1">🤖</span>}{name}{pagoNaConversa(c) > 0 && <span title={`Pagamento confirmado: ${pagoNaConversa(c).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} — ao encerrar, é venda`} className="ml-1.5 align-[1px] text-[10px] font-semibold rounded px-1 py-px bg-ok-soft text-ok">💰 Pago</span>}</span>
          {/* o canal fica aqui, na linha da hora: embaixo, junto das tags, ele acrescentava uma
              faixa inteira — a lista dobrava de altura. Sempre visível: é por ele que a resposta sai */}
          <ChannelBadge channel={c.number} phone="none" className="shrink-0 max-w-[120px]" />
          <span className="tnum text-[10.5px] text-faint shrink-0 font-mono">{time}</span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <LastPreview preview={c.lastMessagePreview} direction={c.lastMessageDirection} status={c.lastMessageStatus} destaque={c.unreadCount > 0} />
          <SeloEspera desde={c.awaitingSince} encerrada={c.status === 'closed'} agora={agora} />
          {/* respondida do celular, sem dono: alguém precisa assumir pelo painel (o celular não diz quem respondeu) */}
          {c.status === 'waiting' && !c.assignee && c.deviceReplyAt && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold rounded-md px-1 py-0.5 shrink-0 bg-wait-soft text-wait" title={`Respondida pelo celular em ${new Date(c.deviceReplyAt).toLocaleString('pt-BR')}, fora do painel. Assuma para o atendimento ter dono.`}>
              <Smartphone size={9} /> Celular
            </span>
          )}
          <SeloNota conversationId={c.id} />
          <SeloVenda conversationId={c.id} />
          {c.unreadCount > 0 && <span className="tnum text-[10px] font-bold bg-accent text-white rounded-full px-1.5 py-0.5 min-w-[20px] text-center shrink-0">{c.unreadCount}</span>}
        </div>
        {/* linha única, de altura fixa e sempre presente (mesmo vazia): nada quebra para baixo e
            todo card tem a mesma altura em qualquer aba. Se só aparecesse quando há badge, a fila
            "Aguardando" (quase sempre sem atendente/tag) ficava com cards mais baixos que as outras */}
        <div className="flex flex-nowrap items-center gap-1 mt-1 h-5 min-w-0">
          {mostrarStatus && <span className={cn('text-[10px] font-semibold rounded-md px-1.5 py-0.5 shrink-0', m.soft, m.color)}>{m.short}</span>}
          {c.ticketExempt && <span className="text-[10px] font-semibold rounded-md px-1.5 py-0.5 shrink-0 bg-field text-muted" title={livre ? 'Conversa livre: sem dono, fora da fila e dos relatórios' : 'Contato isento: atendimento normal, mas fora dos relatórios'}>{livre ? 'Livre' : 'Sem relatório'}</span>}
          <DepartmentBadge department={c.department} className="max-w-[110px] shrink-0" />
          <OriginBadge origin={c.origin} data={c.originData} />
          {encerramento && c.lastClosedAt && <span className="min-w-0 shrink"><LastCloseInline conv={c} small /></span>}
          {encerramento !== 'lugar' && <TagsDoCard c={c} />}
          {/* responsável em qualquer status: em "Encerrado" diz quem atendeu, em "Aguardando" quem vai pegar */}
          {c.assignee && <span className="ml-auto text-[10px] text-faint truncate min-w-0">↳ {c.assignee.name}</span>}
        </div>
      </div>
    </button>
      {/* irmão do card, não filho: botão dentro de botão é HTML inválido */}
      {!selecionando && (
        <button
          type="button"
          title="Mais opções"
          aria-label="Mais opções"
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom }); }}
          className={cn('absolute right-2 top-1.5 p-0.5 rounded bg-field text-muted hover:text-ink opacity-0 group-hover:opacity-100 focus:opacity-100', menu && 'opacity-100')}
        >
          <MoreVertical size={14} />
        </button>
      )}
      {menu && <MenuDoCard c={c} active={active} pos={menu} onFechar={() => setMenu(null)} onIsentar={() => setIsentando(true)} />}
      {isentando && <ExemptConfirm conv={c} open onClose={() => setIsentando(false)} />}
    </div>
  );
}

/**
 * Menu do card. "Marcar como não lida" é lembrete do atendente, como no WhatsApp: só o painel
 * muda, o contato não fica sabendo. Se a conversa está aberta, ela fecha — aberta, a tela a
 * marcaria como lida de novo na próxima mensagem.
 */
function MenuDoCard({ c, active, pos, onFechar, onIsentar }: { c: Conversation; active: boolean; pos: { x: number; y: number }; onFechar: () => void; onIsentar: () => void }) {
  const setConversation = useUI((s) => s.setConversation);
  const isencao = useExemptShortcut(c);
  const marcarNaoLida = useMarkUnread();
  const marcarLida = useMarkRead();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onFechar(); };
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    // a lista rola por baixo de um menu fixo: fechar é melhor que deixá-lo solto no ar
    window.addEventListener('mousedown', fora);
    window.addEventListener('keydown', tecla);
    window.addEventListener('scroll', onFechar, true);
    return () => {
      window.removeEventListener('mousedown', fora);
      window.removeEventListener('keydown', tecla);
      window.removeEventListener('scroll', onFechar, true);
    };
  }, [onFechar]);

  const naoLida = c.unreadCount > 0;
  // não deixa o menu sair pela borda da janela
  const left = Math.min(pos.x, window.innerWidth - 200);
  const top = Math.min(pos.y, window.innerHeight - (isencao.pode ? 80 : 48));
  return createPortal(
    <div ref={ref} role="menu" style={{ left, top }} className="fixed z-50 w-[190px] py-1 rounded-lg border border-line bg-panel shadow-lg">
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          if (naoLida) marcarLida.mutate(c.id);
          else {
            marcarNaoLida.mutate({ id: c.id });
            if (active) setConversation(null);
          }
          onFechar();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] text-ink hover:bg-field"
      >
        {naoLida ? <MailOpen size={14} className="text-muted" /> : <Mail size={14} className="text-muted" />}
        {naoLida ? 'Marcar como lida' : 'Marcar como não lida'}
      </button>
      {isencao.pode && (
        <button
          type="button"
          role="menuitem"
          onClick={() => { onIsentar(); onFechar(); }}
          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] text-ink hover:bg-field"
          title={isencao.isento ? 'Tira o número da lista de isentos' : 'Diretoria, fornecedor, celular da equipe: atendimento normal, mas fora dos relatórios'}
        >
          {isencao.isento ? <Bell size={14} className="text-muted" /> : <BellOff size={14} className="text-muted" />}
          {isencao.isento ? 'Voltar a gerar relatório' : 'Não gerar relatório'}
        </button>
      )}
    </div>,
    document.body,
  );
}

/** Quantas tags cabem no card da fila; o resto vira "+N". Cabeçalho e ficha mostram todas. */
const TAGS_NO_CARD = 2;

type TagDoCard = { id: string; name: string; color: string; tipo: 'principal' | 'atendimento' | 'contato' };

/**
 * Tags do card da lista: no máximo `TAGS_NO_CARD` visíveis, o excedente num "+N" com tooltip.
 * Ordem: principal (etapa no Kanban), demais do atendimento, depois as do contato (📌).
 */
function TagsDoCard({ c }: { c: Conversation }) {
  const todas: TagDoCard[] = [
    ...[...c.tags]
      .sort((x, y) => Number(!!y.isPrimary) - Number(!!x.isPrimary))
      .map(({ tag, isPrimary }) => ({ id: tag.id, name: tag.name, color: tag.color, tipo: isPrimary ? 'principal' as const : 'atendimento' as const })),
    ...(c.contact.tags ?? []).map(({ tag }) => ({ id: `c-${tag.id}`, name: tag.name, color: tag.color, tipo: 'contato' as const })),
  ];
  if (!todas.length) return null;
  const visiveis = todas.slice(0, TAGS_NO_CARD);
  const ocultas = todas.slice(TAGS_NO_CARD);
  return (
    <>
      {visiveis.map((t) => <PilulaTag key={t.id} t={t} className="max-w-[96px] min-w-0" />)}
      {ocultas.length > 0 && <MaisTags tags={ocultas} />}
    </>
  );
}

function PilulaTag({ t, className }: { t: TagDoCard; className?: string }) {
  if (t.tipo === 'principal') {
    return <span title={`${t.name} — tag principal (etapa no Kanban)`} className={cn('inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md text-white', className)} style={{ background: t.color }}><Star size={8} className="fill-current shrink-0" /><span className="truncate">{t.name}</span></span>;
  }
  if (t.tipo === 'contato') {
    return <span title={`${t.name} — tag do contato (permanente)`} className={cn('truncate text-[10px] font-semibold px-1.5 py-0.5 rounded-md border', className)} style={{ borderColor: readableColor(t.color), color: readableColor(t.color) }}>📌 {t.name}</span>;
  }
  return <span title={t.name} className={cn('truncate text-[10px] font-semibold px-1.5 py-0.5 rounded-md', className)} style={{ background: `color-mix(in srgb, ${readableColor(t.color)} 18%, transparent)`, color: readableColor(t.color) }}>{t.name}</span>;
}

/**
 * Pílula "+N" com as tags ocultas no hover. O tooltip vai por portal com `position: fixed`
 * porque a lista rola (`overflow-auto`) e cortaria um absoluto no primeiro/último card.
 */
function MaisTags({ tags }: { tags: TagDoCard[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; acima: boolean } | null>(null);
  const abrir = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    // abre para baixo; perto do rodapé da janela, para cima
    const acima = r.bottom + 160 > window.innerHeight;
    setPos({ left: r.left, top: acima ? r.top - 4 : r.bottom + 4, acima });
  };
  return (
    <span ref={ref} onMouseEnter={abrir} onMouseLeave={() => setPos(null)} className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-field text-muted border border-line cursor-default">
      +{tags.length}
      {pos && createPortal(
        <div
          role="tooltip"
          className="fixed z-50 min-w-[140px] max-w-[240px] rounded-lg border border-line bg-surface shadow-lg p-1.5 flex flex-col gap-1 pointer-events-none"
          style={{ left: pos.left, top: pos.top, transform: pos.acima ? 'translateY(-100%)' : undefined }}
        >
          {tags.map((t) => (
            <span key={t.id} className="flex items-center gap-1.5 text-[11px] text-ink">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t.color }} aria-hidden />
              <span className="truncate">{t.tipo === 'contato' ? '📌 ' : ''}{t.name}</span>
            </span>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}

/**
 * Há quanto tempo o contato espera resposta.
 *
 * É a informação que decide o que atender agora, e ela não está em lugar nenhum da tela: a
 * hora da última mensagem diz *quando* falaram, não *há quanto tempo ninguém responde*. A cor
 * sobe junto com o atraso — o olho precisa achar os atrasados sem ler número por número.
 *
 * Conversa já respondida (ou encerrada) não mostra nada: selo em tudo vira ruído e ninguém
 * mais repara nos vermelhos.
 */
export function SeloEspera({ desde, encerrada, agora }: { desde: string | null; encerrada: boolean; agora: number }) {
  if (!desde || encerrada) return null;
  const minutos = Math.max(0, Math.floor((agora - new Date(desde).getTime()) / 60_000));
  const cor = minutos >= 60 ? 'bg-danger-soft text-danger' : minutos >= 15 ? 'bg-wait-soft text-wait' : 'bg-field text-muted';
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[10px] font-semibold rounded-md px-1 py-0.5 shrink-0 tnum', cor)} title={`Sem resposta desde ${new Date(desde).toLocaleString('pt-BR')}`}>
      <Clock size={9} /> {duracaoCurta(minutos)}
    </span>
  );
}

/** "12min", "3h", "2d" — cabe ao lado da prévia sem empurrar nada. */
export function duracaoCurta(minutos: number) {
  if (minutos < 60) return `${minutos}min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas}h`;
  return `${Math.floor(horas / 24)}d`;
}

export function formatTime(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

/**
 * Nota interna para mim ainda não lida nesta conversa (docs/notas-internas.md#leitura): selo
 * âmbar piscando na lista e no Kanban, para quem dispensou o cartão não perder a nota de vista.
 */
export function SeloNota({ conversationId, className }: { conversationId: string; className?: string }) {
  const n = usePendingNotes().get(conversationId);
  if (!n) return null;
  return (
    <span title={`${n.count > 1 ? `${n.count} notas internas` : 'Nota interna'} de ${n.byName} para você — abra a conversa para ler`}
      className={cn('inline-flex items-center gap-0.5 text-[10px] font-bold rounded-md px-1.5 py-0.5 shrink-0 bg-warn text-white animate-pulse', className)}>
      <Lock size={9} /> Nota{n.count > 1 ? ` ${n.count}` : ''}
    </span>
  );
}
