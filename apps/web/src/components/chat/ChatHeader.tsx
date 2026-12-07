'use client';
import { Fragment } from 'react';
import { X, Hand, ArrowRightLeft, Undo2, UserRound, CalendarPlus, Building2, Trash2, Eraser, EyeOff } from 'lucide-react';
import { ExemptConfirm } from './ExemptConfirm';
import { Button } from '@/components/ui/Button';
import { Ticket as TicketIcon } from 'lucide-react';
import { ArrowLeft, CheckCircle2, RotateCcw, History, BotOff, BellOff, Smartphone, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { isFreeChat, useAiStatus, useDepartments, useSetConversationDepartment, type NumberItem, useClaim, useTransfer, useTransferTargets, useRelease, botPaused, useHasFeature, useSetStatus, useCan, useTyping, type Conversation, type Message } from '@/lib/hooks';
import { DepartmentBadge } from './DepartmentBadge';
import { STATUS_META } from './ConversationList';
import { ZoomableAvatar } from './AvatarViewer';
import { OriginBadge } from './OriginBadge';
import { FaixaVenda } from './SalesSignal';
import { SummaryButton } from './Copilot';
import { formatPhone } from '@/components/ui/PhoneInput';
import { TicketsDaConversa } from './TimelineMarkers';
import type { Dispatch, SetStateAction } from 'react';
import type { ConversationTab } from '@/lib/store';
import type { useConversationTicketsState } from './useConversationTicketsState';

export interface ChatHeaderProps {
  abrirTicket: (msg?: Message) => void | undefined;
  ai: ReturnType<typeof useAiStatus>;
  canalOpen: boolean;
  claim: ReturnType<typeof useClaim>;
  /** assumiu pelo botão: o chat devolve o foco ao campo de mensagem */
  onAssumiu?: () => void;
  conv: Conversation;
  departments: ReturnType<typeof useDepartments>;
  deptOpen: boolean;
  embedded: boolean;
  filaTravada: boolean;
  isentando: boolean;
  mine: boolean;
  mostraCanal: boolean;
  opcoesDeCanal: NumberItem[];
  podeAbrirTicket: boolean;
  podeExcluir: ReturnType<typeof useCan>;
  podeIsentar: ReturnType<typeof useCan>;
  podeLimpar: ReturnType<typeof useCan>;
  podeMexerNoCanal: boolean;
  podeTransferir: ReturnType<typeof useCan>;
  release: ReturnType<typeof useRelease>;
  sched: ReturnType<typeof useHasFeature>;
  setCanalOpen: Dispatch<SetStateAction<boolean>>;
  setClosing: Dispatch<SetStateAction<boolean>>;
  setConversation: (id: string | null) => void;
  setDepartment: ReturnType<typeof useSetConversationDepartment>;
  setDeptOpen: Dispatch<SetStateAction<boolean>>;
  setExcluindo: Dispatch<SetStateAction<boolean>>;
  setFilterStatus: (s: ConversationTab, keep?: boolean) => void;
  setHistorico: Dispatch<SetStateAction<boolean>>;
  setIsentando: Dispatch<SetStateAction<boolean>>;
  setLimpando: Dispatch<SetStateAction<boolean>>;
  setScheduling: Dispatch<SetStateAction<boolean>>;
  setStatus: ReturnType<typeof useSetStatus>;
  setTransferOpen: Dispatch<SetStateAction<boolean>>;
  setTrocandoPara: Dispatch<SetStateAction<NumberItem | null>>;
  ticketsDaConversa: ReturnType<typeof useConversationTicketsState>['ticketsDaConversa'];
  transfer: ReturnType<typeof useTransfer>;
  transferOpen: boolean;
  transferTargets: ReturnType<typeof useTransferTargets>;
  typing: ReturnType<typeof useTyping>;
}

/** Extraído do ChatPane (docs/plano-arquitetura.md, Fase 2). */
export function ChatHeader({ onAssumiu, abrirTicket, ai, canalOpen, claim, conv, departments, deptOpen, embedded, filaTravada, isentando, mine, mostraCanal, opcoesDeCanal, podeAbrirTicket, podeExcluir, podeIsentar, podeLimpar, podeMexerNoCanal, podeTransferir, release, sched, setCanalOpen, setClosing, setConversation, setDepartment, setDeptOpen, setExcluindo, setFilterStatus, setHistorico, setIsentando, setLimpando, setScheduling, setStatus, setTransferOpen, setTrocandoPara, ticketsDaConversa, transfer, transferOpen, transferTargets, typing }: ChatHeaderProps) {
  return (
    <><header className="bg-panel border-b border-line px-3 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        {!embedded && (
          <button className="md:hidden text-muted" onClick={() => setConversation(null)}>
            <ArrowLeft size={20} />
          </button>
        )}
        <ZoomableAvatar name={conv.contact.name ?? conv.contact.phone} phone={conv.contact.phone} src={conv.contact.avatarUrl} />
        {/* o nome tem largura garantida (base 14rem, mínimo 9rem): com `flex-1` e base 0, as ações
            espremiam o nome até sumir antes de quebrarem para a linha de baixo */}
        <div className="min-w-[9rem] flex-[1_1_14rem]">
          <div className="font-semibold text-sm text-ink flex items-center gap-1.5 min-w-0">
            <span className="truncate" title={conv.contact.name ?? formatPhone(conv.contact.phone)}>{conv.contact.name ?? formatPhone(conv.contact.phone)}</span>
            <DepartmentBadge department={conv.department} className="shrink-0 max-w-[140px]" />
            {botPaused(conv) && (
              <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold rounded-full px-2 py-0.5 bg-warn-soft text-warn-ink" title="Automação pausada só nesta conversa">
                <BotOff size={10} />Fluxo pausado
              </span>
            )}
          </div>
          {typing ? (
            <div className="text-xs text-ok font-medium truncate animate-fade-in" aria-live="polite">
              {conv.contact.name ?? formatPhone(conv.contact.phone)} {typing.state === 'recording' ? 'está gravando áudio…' : 'está digitando…'}
            </div>
          ) : (
          <div className="text-xs text-muted truncate tnum flex items-center gap-1.5">
            <span className="truncate">{conv.contact.isGroup ? 'Grupo do WhatsApp' : formatPhone(conv.contact.phone)}{conv.assignee && ` · ${conv.assignee.name}`}</span>
            <OriginBadge origin={conv.origin} data={conv.originData} detailed />
          </div>
          )}
        </div>
        {isFreeChat(conv) ? (
          // conversa livre (grupo; isenta antiga sem dono): sem fila, sem dono, fora dos relatórios
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full px-2.5 py-1 bg-field text-muted" title="Conversa livre: sem dono, fora da fila e dos relatórios">
            <span className="w-1.5 h-1.5 rounded-full bg-current" />Livre
          </span>
        ) : (
          <span className={cn('hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full px-2.5 py-1', STATUS_META[conv.status].soft, STATUS_META[conv.status].color)}>
            <span className="w-1.5 h-1.5 rounded-full bg-current" />{STATUS_META[conv.status].short}
          </span>
        )}
        {/* contato isento: atendimento normal, só fora dos relatórios (docs/contatos-isentos.md).
            Com permissão, o selo é o atalho para voltar a gerar relatório */}
        {conv.ticketExempt && !conv.contact.isGroup && (podeIsentar ? (
          <button type="button" onClick={() => setIsentando(true)} className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full px-2.5 py-1 bg-field text-muted hover:text-ink hover:ring-1 hover:ring-line" title="Contato isento: fora dos relatórios, sem robô e sem pesquisa. Clique para voltar a gerar relatório">
            <EyeOff size={11} />Sem relatório
          </button>
        ) : (
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full px-2.5 py-1 bg-field text-muted" title="Contato isento: fora dos relatórios, sem robô e sem pesquisa">
            <EyeOff size={11} />Sem relatório
          </span>
        ))}
        {/* Encerrar é a ação que fecha o atendimento (e alimenta o relatório de vendas): verde, com
            texto sempre visível e a PRIMEIRA das ações — no fim da fila, ela ia para a segunda linha
            ou ficava atrás do painel da direita e o atendente não achava */}
        {conv.status !== 'closed' ? (isFreeChat(conv) ? null : (
          <Button size="sm" variant="success" className="shrink-0" icon={<CheckCircle2 size={14} />} onClick={() => setClosing(true)} title="Encerrar atendimento e registrar o resultado">
            Encerrar
          </Button>
        )) : (
          <Button size="sm" variant="ghost" className="shrink-0" icon={<RotateCcw size={14} />} loading={setStatus.isPending} onClick={() => setStatus.mutateAsync({ id: conv.id, status: 'in_progress' }).then(() => { toast.ok('Conversa reaberta'); setFilterStatus('in_progress', true); }).catch(toast.err)} title="Reabrir">
            Reabrir
          </Button>
        )}
        {sched.has && (
          <Button size="sm" variant="ghost" icon={<CalendarPlus size={14} />} onClick={() => setScheduling(true)} title="Agendar horário para este contato"><span className="hidden sm:inline">Agendar</span></Button>
        )}
        {podeAbrirTicket && (
          <Button size="sm" variant="ghost" icon={<TicketIcon size={14} />} onClick={() => abrirTicket()} title="Abrir ticket para outro setor a partir desta conversa (para partir de uma mensagem, use o ícone de ticket nela)">
            <span className="hidden lg:inline">Ticket</span>
          </Button>
        )}
        <TicketsDaConversa tickets={ticketsDaConversa.data ?? []} />
        {conv.status === 'waiting' && filaTravada && !conv.assignee && (
          <span className="inline-flex items-center gap-1 rounded-full bg-wait-soft text-wait px-2.5 py-1 text-[11.5px] font-semibold" title="A fila entrega os contatos sozinha, por ordem de chegada e até o limite de cada atendente">
            Na fila · distribuição automática
          </span>
        )}
        {conv.status === 'waiting' && !(filaTravada && !conv.assignee) && (
          <Button size="sm" icon={<Hand size={14} />} loading={claim.isPending} loadingText="Assumindo…" onClick={() => claim.mutateAsync(conv.id).then(() => { toast.ok('Você assumiu este atendimento'); setFilterStatus('in_progress', true); onAssumiu?.(); }).catch(toast.err)} title="Assumir atendimento">
            <span className="hidden sm:inline">Assumir</span>
          </Button>
        )}
        {mostraCanal && (
          <div className="relative">
            <Button size="sm" variant="ghost" icon={<Smartphone size={14} />} onClick={podeMexerNoCanal ? () => setCanalOpen((o) => !o) : undefined}
              title={podeMexerNoCanal ? `Enviando por ${conv.number.label} — trocar o número de envio` : `Enviando por ${conv.number.label}`}>
              <span className="hidden md:inline max-w-[140px] truncate">{conv.number.label}</span>
              {podeMexerNoCanal && <ChevronDown size={12} className="hidden md:inline" />}
            </Button>
            {canalOpen && podeMexerNoCanal && (
              <div className="absolute right-0 top-full mt-1 z-20 w-64 max-w-[calc(100vw-2rem)] rounded-xl bg-panel border border-line shadow-lg py-1 text-sm" onMouseLeave={() => setCanalOpen(false)}>
                <div className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Enviar por outro número</div>
                {opcoesDeCanal.map((n) => (
                  <button key={n.id} onClick={() => { setCanalOpen(false); setTrocandoPara(n); }} className="w-full text-left px-3 py-1.5 hover:bg-field text-ink flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: n.color }} />
                    <span className="truncate">{n.label}</span>
                    <span className="ml-auto text-[10.5px] text-faint shrink-0">{n.provider === 'meta' ? 'Oficial' : 'QR'}{n.id === conv.homeNumber?.id ? ' · original' : ''}</span>
                  </button>
                ))}
                <div className="px-3 pt-1.5 pb-1 text-[11px] text-muted border-t border-line mt-1">A conversa continua a mesma; só muda o número por onde as próximas mensagens saem.</div>
              </div>
            )}
          </div>
        )}
        {conv.status === 'in_progress' && (mine || podeTransferir) && (
          <div className="relative">
            <Button size="sm" variant="ghost" icon={<ArrowRightLeft size={14} />} onClick={() => setTransferOpen((o) => !o)} title="Transferir ou devolver à fila">
              <span className="hidden sm:inline">Transferir</span>
            </Button>
            {transferOpen && (
              <div className="absolute right-0 top-full mt-1 z-20 w-56 rounded-xl bg-panel border border-line shadow-lg py-1 text-sm" onMouseLeave={() => setTransferOpen(false)}>
                <div className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Transferir para</div>
                {transferTargets.data?.filter((a) => a.id !== conv.assignee?.id).map((a) => (
                  <button key={a.id} onClick={() => { setTransferOpen(false); transfer.mutateAsync({ id: conv.id, agentId: a.id }).then(() => toast.ok(`Transferido para ${a.name}`)).catch(toast.err); }} className="w-full text-left px-3 py-1.5 hover:bg-field text-ink flex items-center gap-2">
                    <UserRound size={13} className="text-faint" /> {a.name}
                  </button>
                ))}
                {transferTargets.data?.filter((a) => a.id !== conv.assignee?.id).length === 0 && <div className="px-3 py-1.5 text-muted text-xs">Ninguém mais atende por este número.</div>}
                <div className="border-t border-line my-1" />
                <button onClick={() => { setTransferOpen(false); release.mutateAsync(conv.id).then(() => { toast.ok('Devolvida para a fila'); setFilterStatus('waiting', true); }).catch(toast.err); }} className="w-full text-left px-3 py-1.5 hover:bg-field text-ink flex items-center gap-2">
                  <Undo2 size={13} className="text-faint" /> Devolver à fila
                </button>
              </div>
            )}
          </div>
        )}
        {/* Departamento: mesma regra de quem pode do "Devolver à fila" — o dono, quem tem
            permissão, ou qualquer um enquanto a conversa está sem dono */}
        {(departments.data?.some((d) => d.isActive) || conv.department) && (!conv.assignee || mine || podeTransferir) && (
          <div className="relative">
            <Button size="sm" variant="ghost" icon={<Building2 size={14} />} onClick={() => setDeptOpen((o) => !o)} title="Transferir para outro departamento">
              <span className="hidden lg:inline">Departamento</span>
            </Button>
            {deptOpen && (
              <div className="absolute right-0 top-full mt-1 z-20 w-60 rounded-xl bg-panel border border-line shadow-lg py-1 text-sm" onMouseLeave={() => setDeptOpen(false)}>
                <div className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Transferir para o departamento</div>
                {departments.data?.filter((d) => d.isActive && d.id !== conv.department?.id).map((d) => (
                  <button key={d.id} onClick={() => { setDeptOpen(false); setDepartment.mutateAsync({ id: conv.id, departmentId: d.id }).then(() => { toast.ok(conv.status === 'closed' ? `Departamento: ${d.name}` : `Enviada para a fila de ${d.name}`); if (conv.status !== 'closed') setFilterStatus('waiting', true); }).catch(toast.err); }} className="w-full text-left px-3 py-1.5 hover:bg-field text-ink flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} /> <span className="truncate">{d.name}</span>
                  </button>
                ))}
                {conv.department && (
                  <>
                    <div className="border-t border-line my-1" />
                    <button onClick={() => { setDeptOpen(false); setDepartment.mutateAsync({ id: conv.id, departmentId: null }).then(() => { toast.ok('Conversa sem departamento'); if (conv.status !== 'closed') setFilterStatus('waiting', true); }).catch(toast.err); }} className="w-full text-left px-3 py-1.5 hover:bg-field text-ink flex items-center gap-2">
                      <X size={13} className="text-faint" /> Tirar do departamento
                    </button>
                  </>
                )}
                {conv.status !== 'closed' && <p className="px-3 pt-1.5 pb-1 text-[11px] text-muted border-t border-line mt-1">A conversa volta para a fila (Aguardando) do departamento escolhido.</p>}
              </div>
            )}
          </div>
        )}
        {ai.enabled && <SummaryButton conversationId={conv.id} />}
        <Button size="sm" variant="ghost" icon={<History size={14} />} onClick={() => setHistorico(true)} title="Quem assumiu, transferiu e encerrou — e quando">
          <span className="hidden lg:inline">Histórico</span>
        </Button>
        {podeIsentar && !conv.ticketExempt && !conv.contact.isGroup && (
          <Button size="sm" variant="ghost" icon={<BellOff size={14} />} onClick={() => setIsentando(true)} title="Não gerar relatório para este número (diretoria, fornecedor, celular da equipe): o atendimento segue normal, mas fica fora dos relatórios">
            <span className="hidden xl:inline">Não gerar relatório</span>
          </Button>
        )}
        {isentando && <ExemptConfirm conv={conv} open onClose={() => setIsentando(false)} />}
        {podeLimpar && (
          <Button size="sm" variant="ghost" icon={<Eraser size={14} />} onClick={() => setLimpando(true)} title="Limpar o histórico desta conversa (fica registrado quem limpou)" aria-label="Limpar histórico" />
        )}
        {podeExcluir && (
          <Button size="sm" variant="ghost" className="hover:text-danger" icon={<Trash2 size={14} />} onClick={() => setExcluindo(true)} title="Excluir esta conversa do painel (o contato continua cadastrado)" aria-label="Excluir conversa" />
        )}
      </header>
      {/* IA de vendas (docs/ia-vendas.md): some sozinha para quem não tem o recurso ou não pode ver */}
      {!conv.contact.isGroup && <FaixaVenda conversationId={conv.id} />}
    </>
  );
}
