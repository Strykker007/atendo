'use client';
/** Base do painel: tipos compartilhados, conversas, mensagens e posse do atendimento.
 * É o que quase toda tela usa — por isso os outros arquivos importam daqui, e nunca o contrário. */
'use client';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, ApiError, onAccessToken } from '../api';
import { useUI, type ConversationTab } from '../store';
import { useReviewGate } from '../review-gate';
import type { BillingCycle, ConversationStatus, PlanLimits, FlowDefinition, FlowTrigger, Permission, QuotedRef, MessageContent, SendLimits, DeletedMessageOriginal, TagKind, ReplyField } from '@atendo/shared';
import { ALL_PERMISSIONS } from '@atendo/shared';
import { isFreeConversation } from '@atendo/shared';

export interface Tag { id: string; name: string; color: string; /** transição = do atendimento (padrão); permanente = da pessoa (📌) */ kind?: TagKind; isKanban?: boolean; position?: number; /** aparece ao encerrar como "Comprou" */ showOnWon?: boolean; /** aparece ao encerrar como "Não comprou" */ showOnLost?: boolean; /** opostas diretas: marcar esta tira estas (nos dois sentidos) */ conflictIds?: string[] }
export type SendDelayProfile = 'instant' | 'fast' | 'short' | 'moderate' | 'medium' | 'long';
/** Como o número trata as conversas (docs/contatos-isentos.md#modo-do-número). */
export type NumberAttendanceMode = 'normal' | 'exempt' | 'free' | 'free_reported';
/** Modo livre: sem abas Aguardando/Atendendo/Encerrado, ninguém assume nem encerra. */
export const isFreeMode = (m?: NumberAttendanceMode) => m === 'free' || m === 'free_reported';
export interface NumberItem { id: string; phone: string; label: string; color: string; provider: 'meta' | 'evolution'; status: string; isActive: boolean; createdAt: string; sendDelay: SendDelayProfile; sendDailyLimit: number; /** teto de transmissão por 24h (QR Code) */ campaignDailyLimit?: number; sendLimits?: Partial<SendLimits> | null; warmupStartedAt: string | null; infraCostMonth?: string | number; /** quadro de horários próprio; null = o padrão */ scheduleId?: string | null; /** empresa/unidade do número; null = sem empresa */ companyId?: string | null; /** última vez que o WhatsApp derrubou a conexão (401 device_removed) */ waRemovedAt?: string | null; /** quedas seguidas em 24h */ waRemovedCount?: number; /** conectado, mas parou de receber (chaves corrompidas) — ler o QR de novo */ receiveStalledAt?: string | null; /** reconectou neste instante: mensagens de quando estava fora ainda chegando (NumberSyncNotice) */ syncStartedAt?: string | null; /** reconectar antes disto pede confirmação */ reconnectBlockedUntil?: string | null; /** aquecimento da sessão (QR lido há < 72h); null = operação normal */ warmup?: { phase: number; newConvPerHour: number; minGapMs: number; autoPerHour: number; endsAt: string } | null; /** quem pediu pode gerenciar a conexão deste número (QR, reconectar, excluir) */ manageable?: boolean; /** só quem tem o número marcado em Equipe enxerga (docs/18-perfis-de-acesso.md#número-reservado) */ reserved?: boolean; /** quem recebe atendimento automático (docs/distribuicao-por-numero.md); vazio = todos que enxergam */ receiverIds?: string[]; /** departamento em que as conversas do número nascem (docs/departamentos.md#departamento-do-número) */ defaultDepartmentId?: string | null; /** modo de atendimento (docs/contatos-isentos.md#modo-do-número) */ attendanceMode?: NumberAttendanceMode }
export interface SendingStatus { ok: boolean; reason?: string; limit: number; sent: number; sendDelay: SendDelayProfile; warmupStartedAt: string | null }
export type ProviderConfig = { instanceName?: string } | { phoneNumberId: string; wabaId: string; accessToken: string };
export type ConversationOrigin = 'organic' | 'ad' | 'post' | 'link';
export type ConversationOutcome = 'none' | 'won' | 'lost';
export interface LeadReferral { sourceType: string; sourceId?: string; sourceUrl?: string; headline?: string; body?: string; ctwaClid?: string; mediaUrl?: string }
export interface Conversation {
  id: string; status: ConversationStatus; unreadCount: number; lastMessageAt: string | null; lastMessagePreview: string | null;
  origin: ConversationOrigin; originData: LeadReferral | null;
  activeFlowRunId?: string | null;
  /** robô pausado só nesta conversa (ver `botPaused`); `botPausedUntil` nulo = até retomar manualmente */
  botPausedAt?: string | null; botPausedUntil?: string | null; botPausedBy?: { id: string; name: string } | null;
  lastInboundAt: string | null; numberId: string;
  /** desde quando o contato espera resposta; null = já respondemos */
  awaitingSince: string | null;
  /** respondida pelo celular (fora do painel) enquanto estava sem dono — selo na fila */
  deviceReplyAt?: string | null;
  /** quem mandou a última mensagem: `out` = nós — a lista mostra "Você:" antes da prévia */
  lastMessageDirection?: 'in' | 'out' | null;
  /** status da última mensagem que mandamos (ticks da prévia) e o id dela — o socket atualiza pelo id */
  lastMessageStatus?: string | null; lastOutMessageId?: string | null;
  contact: { id: string; name: string | null; phone: string; /** grupo nas conversas: `phone` é o jid do grupo */ isGroup?: boolean; avatarUrl?: string | null; email?: string | null; /** CPF/CNPJ só dígitos (Pix automático) */ document?: string | null; address?: string | null; note1?: string | null; note2?: string | null; tags?: { tag: Tag }[]; /** pediu para não receber automáticas ("sair") */ optOutAt?: string | null; /** a checagem disse que o telefone não tem WhatsApp */ waInvalidAt?: string | null };
  /** `isPrimary` = etapa do atendimento no Kanban (no máximo uma). Transitórias: saem ao encerrar */
  tags: { tag: Tag; isPrimary?: boolean }[];
  /** último encerramento (sobrevive à reabertura): topo da conversa, aba Encerrado, filtro */
  lastClosedAt?: string | null;
  /** orçamentos pagos ainda sem encerramento (docs/orcamentos.md#venda) — selo "Pago" na lista */
  budgets?: { id: string; totalValue: string | number; paidAt: string | null }[];
  lastCloseOutcome?: ConversationOutcome | null;
  lastCloseReason?: { id: string; name: string; color: string } | null;
  assignee: { id: string; name: string } | null;
  /** departamento da conversa; null = sem departamento */
  departmentId?: string | null;
  department?: { id: string; name: string; color: string; isActive: boolean } | null;
  number: { id: string; label: string; phone?: string; color?: string; provider?: 'meta' | 'evolution'; status?: string };
  /**
   * Troca do número de envio (docs/troca-de-numero.md). Na conversa aberta (`GET /conversations/:id`),
   * `number`/`numberId`/`lastInboundAt` já são os do número de ENVIO e `homeNumber` é o número em
   * que a conversa nasceu. `channelChangedAt` preenchido = já trocou ao menos uma vez.
   */
  homeNumber?: { id: string; label: string; phone?: string; color?: string; provider?: 'meta' | 'evolution'; status?: string };
  channelChangedAt?: string | null;
  /** contato isento: segue a fila normalmente, só fica fora dos relatórios (docs/contatos-isentos.md) */
  ticketExempt?: boolean;
}
/**
 * Conversa livre: aberta e sem dono, fora da fila — o grupo (docs/grupos.md) e as de contato isento
 * marcadas antes de o isento seguir a fila. Mesma regra de `LIVRE` na API.
 */
/** Conversa livre — regra única do shared (`isFreeConversation`, Fase 4 do docs/plano-arquitetura.md). */
export const isFreeChat = (c: Pick<Conversation, 'ticketExempt' | 'status' | 'assignee'>) => isFreeConversation(c);
export interface Message {
  id: string; conversationId: string; direction: 'in' | 'out'; type: string; status: string;
  text: string | null; mediaUrl: string | null; mediaMime: string | null; mediaName: string | null; createdAt: string; error?: string | null;
  externalId?: string | null;
  /** número por onde a mensagem entrou/saiu (null = nota ou mensagem antiga) */
  numberId?: string | null;
  /** veio do histórico do WhatsApp, anterior à conversa no painel (docs/historico-de-mensagens.md) */
  imported?: boolean;
  /** id da mensagem citada no provider */
  quotedId?: string | null;
  /** texto do que foi citado, quando a citada não está no nosso histórico (resposta a status) */
  quotedPreview?: string | null;
  quotedFromStatus?: boolean;
  /** citação já resolvida pela API (`present()`); preferir a ela os campos quoted* soltos */
  quoted?: QuotedRef | null;
  /** reações (emoji) — no 1:1 no máximo uma de cada lado; `fromMe` = feita pelo celular do cliente */
  reactions?: { emoji: string; fromMe: boolean; at: string }[] | null;
  /** nota interna (cadeado): só a equipe vê. `authorName` = nome gravado na nota (sobrevive à remoção do usuário) */
  internal?: boolean; authorId?: string | null; author?: { name: string } | null; authorName?: string | null;
  /** nota interna: quem precisa ler e quando leu (docs/notas-internas.md#leitura) */
  noteReceipts?: { userId: string; userName: string; readAt: string | null }[];
  /** recebida num grupo: quem escreveu (docs/grupos.md#grupos-nas-conversas) */
  senderName?: string | null; senderPhone?: string | null;
  /** grupo: menciona o número da conversa com @ (docs/grupos.md#menções) */
  mentionsMe?: boolean;
  /** botões, lista, localização ou contato; o corpo continua em `text` */
  content?: MessageContent | null;
  /** encaminhada (pelo contato ou pelo atendente); score ≥ 5 = "com frequência" */
  forwarded?: boolean; forwardingScore?: number | null;
  /** apagada: a API já manda sem conteúdo; o original só por `useDeletedOriginal` (conversations.view_deleted) */
  deletedAt?: string | null; deletedByName?: string | null;
  /** true = apagada também no celular do contato */
  deletedForEveryone?: boolean;
  /** texto trocado depois do envio (pelo atendente ou no celular) — a bolha mostra "editada" */
  editedAt?: string | null;
  /** áudio transcrito pelo botão "Transcrever"; null = nunca pedido, '' = sem fala reconhecida */
  transcript?: string | null;
  /** [início, fim] em segundos de cada palavra de `transcript` (split por espaço); null = sem tempo */
  transcriptWords?: ([number, number] | null)[] | null;
  /** enviada sem atendente: pelo celular, WhatsApp Web, outro aparelho ou pela automação */
  sentFrom?: 'phone' | 'web' | 'device' | 'auto' | null;
}
export interface Upload { key: string; url: string; mimeType: string; fileName: string; size: number }
export type SendInput = ({ type: 'text'; text: string } | { type: 'text'; /** chave Pix cadastrada: a API monta o cartão */ pixKeyId: string } | { type: 'image' | 'audio' | 'video' | 'document'; mediaKey: string; text?: string; media: { url: string; mimeType: string; fileName: string } } | { type: 'sticker'; mediaKey: string; media: { url: string; mimeType: string; fileName?: string } }) & {
  /** responder citando uma mensagem (o id dela no provider) */
  quotedExternalId?: string;
  /** grupo: jids marcados com @ (o texto leva "@<número>"; docs/grupos.md#mencionar-pelo-painel) */
  mentions?: string[];
  /**
   * Caracteres que o atendente NÃO digitou (resposta rápida, colado, só mídia): a API mostra
   * "digitando…" ao contato pelo tempo de escrevê-los antes de entregar. Ausente = tudo digitado.
   */
  simulateTypingChars?: number;
  /** uma por envio (não por tentativa): a API devolve a mesma mensagem se a requisição repetir */
  idempotencyKey?: string;
};
export interface QuickReplyItem { id: string; title: string; body: string; mediaKey?: string | null; mediaType?: 'image' | 'audio' | 'video' | 'document' | null; mediaName?: string | null; mediaMime?: string | null; mediaUrl?: string | null; /** campos para preencher (docs/respostas-rapidas.md#campos-para-preencher); vazio = resposta comum */ fields?: ReplyField[] | null; /** pede foto/arquivo na hora do envio */ askMedia?: boolean }
export interface Folder { id: string; name: string; /** unidade dona da pasta; null = geral (docs/respostas-rapidas.md#pasta-por-unidade) */ companyId?: string | null; replies: QuickReplyItem[] }

export const useNumbers = () => useQuery({ queryKey: ['numbers'], queryFn: () => api<NumberItem[]>('/numbers') });
/** Números cujas ligações não me avisam (docs/ligacoes.md#silenciar-por-número). Preferência só minha. */
export const useCallMutes = () => useQuery({ queryKey: ['call-mutes'], queryFn: () => api<{ numberIds: string[] }>('/numbers/call-mutes'), staleTime: 60_000 });
export const useSetCallMutes = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (numberIds: string[]) => api<{ numberIds: string[] }>('/numbers/call-mutes', { method: 'PUT', body: JSON.stringify({ numberIds }) }),
    onSuccess: (r) => qc.setQueryData(['call-mutes'], r),
  });
};
export const useTags = () => useQuery({ queryKey: ['tags'], queryFn: () => api<Tag[]>('/tags') });
/**
 * Tags oferecidas num lugar: só as do tipo (`transition` no atendimento, `permanent` no contato)
 * + as já marcadas ali (vínculo de antes da separação dos tipos continua visível e removível).
 * Sem `kind` na resposta conta como transição.
 */
export const tagsOfKind = (all: Tag[] | undefined, kind: TagKind, keep: string[] = []) => (all ?? []).filter((t) => (t.kind ?? 'transition') === kind || keep.includes(t.id));
export const useQuickReplies = () => useQuery({ queryKey: ['quick-replies'], queryFn: () => api<Folder[]>('/quick-replies') });
/**
 * Unidade do número da conversa (docs/empresas.md#o-que-é-de-cada-unidade): `undefined` sem conversa
 * (tela de configuração), `'carregando'` até saber, `null` número sem unidade.
 */
export function useConversationCompany(conversationId: string | null | undefined): string | null | undefined | 'carregando' {
  const numeros = useNumbers();
  const conv = useConversation(conversationId ?? null).data;
  if (!conversationId) return undefined;
  return conv && numeros.data ? numeros.data.find((n) => n.id === conv.numberId)?.companyId ?? null : 'carregando';
}
/** Só o que vale na unidade: as coisas gerais (sem `companyId`) e as dela. Até saber a unidade, nada (nunca mostrar tudo antes). */
export function soDaUnidade<T extends { companyId?: string | null }>(lista: T[] | undefined, unidade: string | null | undefined | 'carregando'): T[] | undefined {
  if (unidade === undefined || !lista) return lista;
  if (unidade === 'carregando') return undefined;
  return lista.filter((x) => !x.companyId || x.companyId === unidade);
}
/**
 * Pastas que valem na conversa: as gerais e as da unidade do número dela (docs/respostas-rapidas.md#pasta-por-unidade).
 * Matriz e filial no mesmo cliente têm Pix e endereço diferentes: quem responde pela filial não
 * pode ver a resposta "Chave Pix" da matriz. Sem conversa (tela de configuração), todas.
 */
export function useConversationQuickReplies(conversationId: string | null | undefined) {
  const q = useQuickReplies();
  const unidade = useConversationCompany(conversationId);
  const data = useMemo(() => soDaUnidade(q.data, unidade), [q.data, unidade]);
  return { ...q, data };
}
/** No cliente: se o preço escala por empresa. Na empresa: herda do grupo ou tem assinatura própria (docs/empresas.md#cobrança). */
export type BillingType = 'INDIVIDUAL' | 'CONSOLIDATED_GROUP';

export interface Usage {
  period: string;
  billingEnabled: boolean;
  /** gateway dos checkouts novos: asaas = modal PIX/cartão; stripe = redireciona ao Checkout */
  gateway: 'asaas' | 'stripe' | null;
  /** onde a assinatura atual nasceu (portal do Stripe x cobrança do Asaas) */
  subscriptionGateway: 'asaas' | 'stripe' | null;
  cancelAtPeriodEnd: boolean;
  graceUntil: string | null;
  planId: string | null;
  used: { messages: number; templates: number; numbers: number; agents: number; flows: number; quickReplies: number; messagesIn: number; conversations: number; companies?: number };
  limits: PlanLimits | null;
  status: string | null;
  plan: string | null;
  /** plano gratuito: sem fatura. `durationDays` null = permanente; senão termina em `currentPeriodEnd` */
  freePlan: { durationDays: number | null } | null;
  billingCycle: BillingCycle | null;
  /** valor do ciclo já multiplicado pelas unidades do grupo */
  priceMonth: number | null;
  /** grupo consolidado: quantas empresas a assinatura cobra (1 fora do grupo) */
  units: number;
  billingType: BillingType;
  /** reajuste já avisado e ainda não aplicado */
  priceChange: { priceMonth: number; at: string } | null;
  /** condições negociadas com o dono (valor e/ou limites) — `expiresAt` null = sem data */
  customPlan: { expiresAt: string | null } | null;
  currentPeriodEnd: string | null;
  /** assinatura no Asaas: próxima parcela ainda não gerada e o último dia para cancelar sem ela (AAAA-MM-DD) */
  cancelDeadline: { nextCharge: string; cancelBy: string } | null;
  overageAmount: number;
  /**
   * Uso x limite já calculado pela API com a mesma regra do envio (unidade do plano: mensagens
   * ou conversas). Não recalcular a partir de `limits`/`used` — foi assim que um plano por
   * conversa ilimitado mostrou "92% do plano". `null` = sem assinatura.
   */
  quota: {
    unit: 'messages' | 'conversations';
    /** null = nada com teto (ilimitado) */
    ratio: number | null;
    metric: 'messages' | 'conversations' | 'templates' | null;
    blocked: boolean;
    /** motivo do bloqueio (mesmo texto do envio) */
    reason: string | null;
    templatesBlocked: boolean;
    overage: boolean;
  } | null;
  /**
   * Mensalidade por Pix (só para quem paga): falta o CPF/CNPJ para entrar na cobrança automática,
   * ou a mensalidade vence nos próximos dias (`daysLeft` 0 = hoje). docs/05#lembretes-da-mensalidade
   */
  billingNotice?: { kind: 'needs_document' } | { kind: 'payment_due'; value: number; dueDate: string; daysLeft: number; /** false = sem gateway e sem cobrança gerada: o Pix sai em Vencimentos */ hasCharge?: boolean }
    /** conta nova com a cobrança de ativação em aberto (docs/05#cobrança-de-ativação) */
    | { kind: 'activation_due'; value: number; dueDate: string; daysLeft: number; items: { description: string; value: number }[] } | null;
  /** avisos de cobrança pausados pelo dono (docs/05#pausar-avisos-de-cobrança): sem "Pagamento pendente" */
  billingNoticesPaused?: boolean;
}
export const useUsage = () => useQuery({ queryKey: ['usage'], queryFn: () => api<Usage>('/billing/usage'), refetchInterval: 60_000 });

export type OrdemConversas = 'recent' | 'waiting';

export type ConversationsQuery = { status: ConversationTab; /** vazio/ausente = todos os números */ numberIds?: string[]; departmentId?: string | null; tagIds: string[]; search?: string; /** com `search`: procura em todas as abas (aguardando, atendendo, encerrado) */ everywhere?: boolean; origin?: ConversationOrigin | null; assigneeId?: string | null; sort?: OrdemConversas; closeReasonId?: string | null; lastOutcome?: 'won' | 'lost' | null; onlyTickets?: boolean };
/** Tamanho da página no servidor (`take` padrão de GET /conversations). Página cheia = pode haver mais. */
export const CONVERSATIONS_PAGE = 50;

function conversationsParams(q: ConversationsQuery) {
  // "Livres": contatos isentos de ticket, em qualquer status (docs/contatos-isentos.md)
  const p = new URLSearchParams(q.status === 'free' ? { free: '1' } : { status: q.status });
  if (q.numberIds?.length) p.set('numberId', [...q.numberIds].sort().join(','));
  if (q.departmentId) p.set('departmentId', q.departmentId);
  if (q.onlyTickets && q.status !== 'free') p.set('ticket', '1');
  if (q.assigneeId) p.set('assigneeId', q.assigneeId);
  if (q.origin) p.set('origin', q.origin);
  if (q.tagIds.length) p.set('tagIds', q.tagIds.join(','));
  if (q.search) p.set('search', q.search);
  if (q.search && q.everywhere) p.set('everywhere', '1');
  if (q.sort && q.sort !== 'recent') p.set('sort', q.sort);
  if (q.closeReasonId) p.set('closeReasonId', q.closeReasonId);
  if (q.lastOutcome) p.set('lastOutcome', q.lastOutcome);
  return p;
}

/** Primeira página da lista — é a que o tempo real mantém atualizada (socket, envio, assumir…). */
export const useConversations = (q: ConversationsQuery) =>
  useQuery({
    queryKey: ['conversations', q],
    queryFn: () => api<Conversation[]>(`/conversations?${conversationsParams(q)}`),
    // sempre "velha": trocar de aba busca de novo (troca de chave só refaz a busca de dado velho).
    // A lista de outra aba no cache podia ser de antes de encerrar/assumir
    staleTime: 0,
  });

/**
 * Páginas seguintes da lista, ao rolar até o fim. Antes a lista parava nas 50 primeiras: "Encerradas"
 * com 338 conversas mostrava só 50 e rolar não trazia o resto.
 *
 * Fica fora do cache `['conversations']` de propósito: todo o tempo real (socket, envio, assumir)
 * mexe nesse cache como uma lista simples, e transformá-lo em páginas quebraria cada um desses
 * pontos. O que muda costuma subir para a primeira página; por isso o que já está nela some daqui.
 * Trocar filtro/aba recomeça do zero.
 */
export function useOlderConversations(q: ConversationsQuery, primeira: Conversation[] | undefined) {
  const chave = JSON.stringify(q);
  const [estado, setEstado] = useState<{ chave: string; itens: Conversation[]; fim: boolean }>({ chave, itens: [], fim: false });
  const [carregando, setCarregando] = useState(false);
  const atual = estado.chave === chave ? estado : { chave, itens: [] as Conversation[], fim: false };
  const temMais = !!primeira && primeira.length >= CONVERSATIONS_PAGE && !atual.fim;

  const carregar = useCallback(async () => {
    if (carregando || !temMais || !primeira?.length) return;
    const cursor = (atual.itens[atual.itens.length - 1] ?? primeira[primeira.length - 1]).id;
    setCarregando(true);
    try {
      const p = conversationsParams(q);
      p.set('cursor', cursor);
      const pagina = await api<Conversation[]>(`/conversations?${p}`);
      setEstado({ chave, itens: [...atual.itens, ...pagina.filter((c) => !atual.itens.some((x) => x.id === c.id))], fim: pagina.length < CONVERSATIONS_PAGE });
    } catch {
      // falhou (rede): para de tentar até a pessoa trocar de filtro, em vez de martelar a API a cada rolagem
      setEstado({ ...atual, fim: true });
    } finally {
      setCarregando(false);
    }
  }, [carregando, temMais, primeira, atual, chave]); // eslint-disable-line react-hooks/exhaustive-deps

  const naPrimeira = new Set((primeira ?? []).map((c) => c.id));
  return { itens: atual.itens.filter((c) => !naPrimeira.has(c.id) && ((q.everywhere && q.search) || c.status === q.status)), carregar, carregando, temMais };
}

export const invConv = (qc: ReturnType<typeof useQueryClient>, id: string) => {
  qc.invalidateQueries({ queryKey: ['conversations'] });
  qc.invalidateQueries({ queryKey: ['conversation', id] });
  qc.invalidateQueries({ queryKey: ['conversation-counts'] });
};

export const useConversationCounts = (numberIds: string[] = [], departmentId: string | null = null, onlyTickets = false) =>
  useQuery({
    queryKey: ['conversation-counts', [...numberIds].sort().join(','), departmentId, onlyTickets],
    queryFn: () => {
      const p = new URLSearchParams();
      if (numberIds.length) p.set('numberId', [...numberIds].sort().join(','));
      if (departmentId) p.set('departmentId', departmentId);
      if (onlyTickets) p.set('ticket', '1');
      return api<{ waiting: number; in_progress: number; closed: number; in_progress_mine: number; in_progress_all: number; free: number }>(`/conversations/counts${p.toString() ? `?${p}` : ''}`);
    },
    refetchInterval: 30_000,
  });

// ---- posse do atendimento ----
// feedback pendente que trava (docs/feedback-de-atendimento.md#trava): a recusa abre a tela de pendências
export const useClaim = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api<Conversation>(`/conversations/${id}/claim`, { method: 'POST' }), onSuccess: (_, id) => invConv(qc, id), onError: (e) => { if (e instanceof ApiError && e.code === 'reviews_pending') useReviewGate.getState().show(true); } }); };
/** Quem pode receber a conversa: tem acesso ao número dela (mesma filial ou "todos os números"). */
export const useTransferTargets = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['transfer-targets', id], enabled, queryFn: () => api<{ id: string; name: string }[]>(`/conversations/${id}/transfer-targets`) });
export const useTransfer = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, agentId }: { id: string; agentId: string }) => api<Conversation>(`/conversations/${id}/transfer`, { method: 'POST', body: JSON.stringify({ agentId }) }), onSuccess: (_, v) => invConv(qc, v.id) }); };
/** Troca o número de envio da conversa — só API oficial (docs/troca-de-numero.md) */
export const useSwitchChannel = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, numberId }: { id: string; numberId: string }) => api<Conversation>(`/conversations/${id}/channel`, { method: 'POST', body: JSON.stringify({ numberId }) }), onSuccess: (_, v) => { invConv(qc, v.id); qc.invalidateQueries({ queryKey: ['conversation-events', v.id] }); } }); };
export const useRelease = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api<Conversation>(`/conversations/${id}/release`, { method: 'POST' }), onSuccess: (_, id) => invConv(qc, id) }); };

export const useConversation = (id: string | null) =>
  useQuery({ queryKey: ['conversation', id], enabled: !!id, queryFn: () => api<Conversation>(`/conversations/${id}`) });

/** Tamanho da página no servidor. Se mudar lá, muda aqui: é o que diz se ainda há passado. */
export const PAGINA_MENSAGENS = 50;

/**
 * Mensagens da conversa, do fim para trás.
 *
 * Nada é apagado no banco — a conversa inteira fica guardada para sempre. O que não dá é
 * carregar tudo de uma vez: um cliente de dois anos tem milhares de mensagens, e abrir a
 * conversa baixaria todas antes de mostrar a primeira. Então vem a última página e o resto
 * sobe conforme a pessoa rola, como no WhatsApp.
 *
 * Cada página vem do servidor da mais nova para a mais antiga; o cursor é o id da última
 * linha recebida.
 */
export const useMessages = (conversationId: string | null) =>
  useInfiniteQuery({
    queryKey: ['messages', conversationId],
    enabled: !!conversationId,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api<Message[]>(`/conversations/${conversationId}/messages${pageParam ? `?cursor=${pageParam}` : ''}`),
    // página incompleta = chegou no começo da conversa, não há mais o que buscar
    getNextPageParam: (ultima) => (ultima.length < PAGINA_MENSAGENS ? undefined : ultima[ultima.length - 1]?.id),
  });

/**
 * As páginas viram uma lista só, em ordem cronológica (a tela lê de cima para baixo).
 *
 * Ordena pelo horário da mensagem, não pela ordem de chegada: o socket põe cada mensagem nova
 * no topo da página 0, e quando o número reconecta a Evolution despeja o atraso fora de ordem
 * (a das 00:51 chegava antes da das 00:41). O sort é estável — empate no mesmo segundo fica na
 * ordem de chegada, igual à API.
 */
export function mensagensEmOrdem(data?: InfiniteData<Message[]>): Message[] {
  return (data?.pages.flat() ?? [])
    .slice()
    .reverse()
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

/**
 * Insere/atualiza uma mensagem no cache da conversa (mesma lógica do socket).
 *
 * A página 0 é a mais recente, e dentro dela a ordem é do mais novo para o mais antigo —
 * por isso a mensagem nova entra no **começo** dela. Colocar no fim a jogaria para o meio da
 * conversa, entre mensagens antigas.
 */
export function upsertMessageInCache(qc: ReturnType<typeof useQueryClient>, m: Message) {
  qc.setQueryData<InfiniteData<Message[]>>(['messages', m.conversationId], (old) => {
    if (!old) return old;
    let achou = false;
    const pages = old.pages.map((p) =>
      p.map((x) => {
        if (x.id !== m.id) return x;
        achou = true;
        return { ...x, ...m };
      }),
    );
    if (achou) return { ...old, pages };
    return { ...old, pages: pages.map((p, i) => (i === 0 ? [m, ...p] : p)) };
  });
  // tick da prévia na lista: o status da última enviada chega por aqui (entregue, lida, falha)
  if (m.direction !== 'out') return;
  for (const [key, lista] of qc.getQueriesData<Conversation[]>({ queryKey: ['conversations'] })) {
    if (!Array.isArray(lista) || !lista.some((c) => c.lastOutMessageId === m.id && c.lastMessageStatus !== m.status)) continue;
    qc.setQueryData<Conversation[]>(key, lista.map((c) => (c.lastOutMessageId === m.id ? { ...c, lastMessageStatus: m.status } : c)));
  }
}

/** O que o contato está fazendo agora; `at` = quando o evento chegou. Alimentado pelo socket (`typing`). */
export type Typing = { state: 'composing' | 'recording'; at: number } | null;
/** Sem novo evento nesse tempo, o indicador some: o "parou" do WhatsApp às vezes não chega. */
export const TYPING_TIMEOUT_MS = 5_000;

/** "Digitando…"/"gravando áudio…" do contato nesta conversa. Some sozinho após `TYPING_TIMEOUT_MS`. */
export function useTyping(conversationId: string | null): Typing {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['typing', conversationId], enabled: false, staleTime: Infinity, queryFn: () => null as Typing });
  useEffect(() => {
    if (!data) return;
    const t = setTimeout(() => qc.setQueryData(['typing', conversationId], null), Math.max(0, data.at + TYPING_TIMEOUT_MS - Date.now()));
    return () => clearTimeout(t);
  }, [data, conversationId, qc]);
  return data ?? null;
}

/**
 * Zera o contador de não lidas da conversa aberta.
 *
 * A rota existia desde o começo e **ninguém a chamava**: o balãozinho de não lidas aparecia,
 * a pessoa abria a conversa, lia tudo, e o número continuava lá para sempre. Um contador que
 * nunca zera é pior que contador nenhum, porque ensina a ignorá-lo.
 */
/**
 * "digitando…" do atendente no WhatsApp do contato, com começo e fim (só número QR; a API
 * decide). Enquanto a pessoa digita, renova a cada 2 s; 3 s sem teclar, enviar, apagar o texto ou
 * trocar de conversa manda "parou". Falha é ignorada — é humanização, não pode travar o chat.
 */
export function useTypingPresence(conversationId: string | null | undefined) {
  const ativo = useRef<string | null>(null);
  const ultimo = useRef(0);
  const ocioso = useRef<ReturnType<typeof setTimeout> | null>(null);

  const post = (id: string, state: 'composing' | 'paused') =>
    api(`/conversations/${id}/typing`, { method: 'POST', body: JSON.stringify({ state }) }).catch(() => undefined);

  const parar = useCallback(() => {
    if (ocioso.current) clearTimeout(ocioso.current);
    ocioso.current = null;
    const id = ativo.current;
    ativo.current = null;
    ultimo.current = 0;
    if (id) void post(id, 'paused');
  }, []);

  /** chamar a cada mudança do texto */
  const digitou = useCallback((text: string) => {
    if (!conversationId || !text.trim()) return parar();
    if (ativo.current && ativo.current !== conversationId) parar();
    if (Date.now() - ultimo.current >= 2_000) {
      ativo.current = conversationId;
      ultimo.current = Date.now();
      void post(conversationId, 'composing');
    }
    if (ocioso.current) clearTimeout(ocioso.current);
    ocioso.current = setTimeout(parar, 3_000);
  }, [conversationId, parar]);

  // trocou de conversa ou saiu da tela: para o "digitando" da anterior
  useEffect(() => parar, [conversationId, parar]);

  return { digitou, parar };
}

/** Badge de não lidas no cache da lista de conversas e nos cards do Kanban (mesmo atendimento). */
function aplicarNaoLidas(qc: ReturnType<typeof useQueryClient>, id: string, n: (atual: number) => number) {
  qc.setQueriesData<Conversation[]>({ queryKey: ['conversations'] }, (old) =>
    old?.map((c) => (c.id === id ? { ...c, unreadCount: n(c.unreadCount) } : c)),
  );
  qc.setQueriesData<{ cards: { id: string; unreadCount: number }[] }>({ queryKey: ['kanban'] }, (b) =>
    b && { ...b, cards: b.cards.map((c) => (c.id === id ? { ...c, unreadCount: n(c.unreadCount) } : c)) },
  );
}

export const useMarkRead = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/conversations/${id}/read`, { method: 'POST' }),
    // some da lista na hora, sem esperar o servidor: é só um badge, e esperar faz piscar
    onMutate: (id) => aplicarNaoLidas(qc, id, () => 0),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation-counts'] }),
  });
};

/**
 * Marcar como não lida (docs/08-frontend.md). `messageId` = a partir daquela mensagem.
 * O badge aparece na hora; o número exato vem do servidor (e chega aos outros pelo socket).
 */
export const useMarkUnread = () => {
  const qc = useQueryClient();
  const aplicar = (id: string, n: (atual: number) => number) => aplicarNaoLidas(qc, id, n);
  return useMutation({
    mutationFn: ({ id, messageId }: { id: string; messageId?: string }) =>
      api<{ unreadCount: number }>(`/conversations/${id}/unread`, { method: 'PATCH', body: JSON.stringify({ messageId }) }),
    onMutate: ({ id }) => aplicar(id, (atual) => Math.max(atual, 1)),
    onSuccess: (conv, { id }) => {
      aplicar(id, () => conv.unreadCount);
      qc.invalidateQueries({ queryKey: ['conversation-counts'] });
    },
    onError: () => { qc.invalidateQueries({ queryKey: ['conversations'] }); qc.invalidateQueries({ queryKey: ['kanban'] }); },
  });
};

/**
 * Envio do atendente. `expectedNumberId` é o canal que a tela está mostrando: a API só confere
 * (quem escolhe o número é a conversa) e devolve 409 `number_changed` se a conversa mudou de canal —
 * aí recarrega a conversa para a tela mostrar o canal novo antes de qualquer reenvio.
 */
/** Figurinha recente da empresa (seletor do campo): `key` reenvia o mesmo arquivo, `url` é a prévia. */
export interface RecentSticker { id: string; key: string; url: string }
/** Figurinhas recentes da empresa — só busca com o seletor aberto (docs/envio.md#figurinhas). */
export const useRecentStickers = (enabled: boolean) => useQuery({ queryKey: ['stickers-recent'], queryFn: () => api<RecentSticker[]>('/conversations/stickers'), enabled, staleTime: 60_000 });

export const useSendMessage = (conversationId: string | null, expectedNumberId?: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendInput) => api<Message>(`/conversations/${conversationId}/messages`, { method: 'POST', body: JSON.stringify({ ...input, expectedNumberId }) }),
    // aparece na hora, mesmo se o socket estiver reconectando
    // cold-quota: responder contato frio no QR gasta uma vaga do dia
    onSuccess: (m) => { upsertMessageInCache(qc, m); moverConversaParaTopo(qc, m); qc.invalidateQueries({ queryKey: ['usage'] }); qc.invalidateQueries({ queryKey: ['cold-quota'] }); },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'number_changed') {
        qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
        qc.invalidateQueries({ queryKey: ['conversations'] });
      }
    },
  });
};

/**
 * Atualiza só a conversa da mensagem enviada nas listas em cache (prévia, hora e, na ordem
 * "recentes", sobe para o topo). As outras linhas ficam como estão — nada de trocar a lista
 * inteira pelo que veio no envio. O refetch que o socket dispara depois corrige o resto.
 */
function moverConversaParaTopo(qc: ReturnType<typeof useQueryClient>, m: Message) {
  for (const [key, lista] of qc.getQueriesData<Conversation[]>({ queryKey: ['conversations'] })) {
    const i = lista?.findIndex((c) => c.id === m.conversationId) ?? -1;
    if (!lista || i < 0) continue;
    const atual = { ...lista[i], lastMessageAt: m.createdAt, lastMessagePreview: m.text || lista[i].lastMessagePreview, lastMessageDirection: 'out' as const, lastOutMessageId: m.id, lastMessageStatus: m.status, awaitingSince: null };
    const ordem = (key[1] as { sort?: OrdemConversas } | undefined)?.sort ?? 'recent';
    const resto = lista.filter((_, j) => j !== i);
    qc.setQueryData<Conversation[]>(key, ordem === 'recent' ? [atual, ...resto] : lista.map((c, j) => (j === i ? atual : c)));
  }
}

export const useSendNote = (conversationId: string | null) => {
  const qc = useQueryClient();
  // texto e/ou imagem (print do atendimento, docs/notas-internas.md#imagem)
  return useMutation({
    mutationFn: (v: string | { text: string; image?: Upload | null }) => {
      const { text, image } = typeof v === 'string' ? { text: v, image: null } : v;
      return api<Message>(`/conversations/${conversationId}/notes`, { method: 'POST', body: JSON.stringify({ text, ...(image && { mediaKey: image.key, mediaMime: image.mimeType, mediaName: image.fileName }) }) });
    },
    onSuccess: (m) => upsertMessageInCache(qc, m),
  });
};

export const useResend = () =>
  useMutation({ mutationFn: ({ conversationId, messageId }: { conversationId: string; messageId: string }) => api<Message>(`/conversations/${conversationId}/messages/${messageId}/resend`, { method: 'POST' }) });

/** Reação do atendente a uma mensagem. `emoji` vazio retira. */
export const useReact = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageId, emoji }: { conversationId: string; messageId: string; emoji: string }) =>
      api<Message>(`/conversations/${conversationId}/messages/${messageId}/react`, { method: 'POST', body: JSON.stringify({ emoji }) }),
    // aparece na hora, mesmo se o socket estiver reconectando
    onSuccess: (m) => upsertMessageInCache(qc, m),
  });
};

/**
 * Apagar mensagem (docs/apagar-mensagens.md). `notice` preenchido = foi apagada só no painel
 * (Meta, prazo do WhatsApp, recebida…) e a tela precisa dizer isso ao atendente.
 */
export const useDeleteMessage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageId }: { conversationId: string; messageId: string }) =>
      api<{ message: Message; forEveryone: boolean; notice: string | null }>(`/conversations/${conversationId}/messages/${messageId}`, { method: 'DELETE' }),
    onSuccess: (r) => { upsertMessageInCache(qc, r.message); qc.invalidateQueries({ queryKey: ['conversation-events', r.message.conversationId] }); },
  });
};

/** Editar a própria mensagem de texto (docs/editar-mensagens.md). */
export const useEditMessage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageId, text }: { conversationId: string; messageId: string; text: string }) =>
      api<Message>(`/conversations/${conversationId}/messages/${messageId}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
    onSuccess: (m) => { upsertMessageInCache(qc, m); qc.invalidateQueries({ queryKey: ['conversation-events', m.conversationId] }); qc.invalidateQueries({ queryKey: ['conversations'] }); },
  });
};

/** Conteúdo original de uma apagada. Só busca quando quem audita pede para ver. */
export const useDeletedOriginal = (m: Pick<Message, 'id' | 'conversationId'>, enabled: boolean) =>
  useQuery({
    queryKey: ['deleted-original', m.id],
    enabled,
    queryFn: () => api<DeletedMessageOriginal>(`/conversations/${m.conversationId}/messages/${m.id}/original`),
    // URL de mídia assinada expira: não guardar por muito tempo
    staleTime: 60_000,
  });

/**
 * Tira uma conversa excluída de tudo que o painel tem em cache (listas, contagens, a própria) e
 * fecha se estiver aberta. Usado no sucesso local e no evento `conversation_deleted` do socket.
 */
export const dropConversationFromCache = (qc: ReturnType<typeof useQueryClient>, id: string) => {
  qc.setQueriesData<{ pages?: { items?: { id: string }[] }[] } | { id: string }[] | undefined>({ queryKey: ['conversations'] }, (old) => {
    if (!old) return old;
    if (Array.isArray(old)) return old.filter((c) => c.id !== id);
    if (old.pages) return { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items?.filter((c) => c.id !== id) })) };
    return old;
  });
  qc.removeQueries({ queryKey: ['conversation', id] });
  qc.removeQueries({ queryKey: ['messages', id] });
  qc.invalidateQueries({ queryKey: ['conversations'] });
  qc.invalidateQueries({ queryKey: ['conversation-counts'] });
  if (useUI.getState().conversationId === id) useUI.getState().setConversation(null);
};

/** Excluir a conversa inteira (só no painel; o contato fica). Recusa com venda registrada. */
export const useDeleteConversation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => api<{ ok: true }>(`/conversations/${conversationId}`, { method: 'DELETE' }),
    onSuccess: (_, id) => dropConversationFromCache(qc, id),
  });
};

/** Limpar o histórico da conversa (só no painel). */
export const useClearHistory = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => api<{ cleared: number; cancelled: number }>(`/conversations/${conversationId}/messages`, { method: 'DELETE' }),
    onSuccess: (_, id) => { qc.invalidateQueries({ queryKey: ['messages', id] }); invConv(qc, id); qc.invalidateQueries({ queryKey: ['conversation-events', id] }); },
  });
};

/**
 * Encaminha uma mensagem para outras conversas. Cada destino é um envio normal; os que falharem
 * voltam em `failed` (sem posse, fora da janela da Meta, número desconectado…).
 */
export const useForwardMessage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageId, targetConversationIds }: { conversationId: string; messageId: string; targetConversationIds: string[] }) =>
      api<{ sent: Message[]; failed: { conversationId: string; error: string }[] }>(`/conversations/${conversationId}/messages/${messageId}/forward`, { method: 'POST', body: JSON.stringify({ targetConversationIds }) }),
    onSuccess: (r) => { r.sent.forEach((m) => upsertMessageInCache(qc, m)); qc.invalidateQueries({ queryKey: ['usage'] }); },
  });
};

/** Upload multipart: passa pelo `api` (que já trata FormData) para ganhar o refresh do token. */
export const uploadFile = (file: File) => {
  const form = new FormData();
  form.append('file', file);
  return api<Upload>('/uploads', { method: 'POST', body: form });
};

/**
 * Link novo do arquivo da mensagem, pedido no clique: o que veio com a lista vence em ~1 h.
 * `download` = a API manda `Content-Disposition: attachment` com o nome original.
 */
export const mediaLink = (conversationId: string, messageId: string, download = false) =>
  api<{ url: string }>(`/conversations/${conversationId}/messages/${messageId}/media${download ? '?download=1' : ''}`).then((r) => r.url);

/** Abre o arquivo em aba nova. A aba nasce no clique (senão o navegador bloqueia o pop-up) e recebe o link quando chegar. */
export async function openMediaInTab(conversationId: string, messageId: string) {
  const tab = window.open('about:blank', '_blank');
  try {
    const url = await mediaLink(conversationId, messageId);
    if (tab) tab.location.href = url; else window.open(url, '_blank', 'noopener');
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** Baixa com o nome original. Resposta `attachment` não troca de página: o navegador só salva. */
export async function downloadMedia(conversationId: string, messageId: string) {
  const a = document.createElement('a');
  a.href = await mediaLink(conversationId, messageId, true);
  a.rel = 'noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Só o que o WhatsApp exibe como mídia vira imagem/áudio/vídeo; o resto (txt, exe, .mov, HEIC,
 * BMP…) vai como documento — mandado como vídeo/imagem o WhatsApp recusa ou não abre.
 */
export const mediaTypeOf = (mime: string): 'image' | 'audio' | 'video' | 'document' =>
  /^image\/(jpeg|png|webp|gif)$/.test(mime) ? 'image'
    : /^audio\/(ogg|mpeg|mp4|aac|webm|amr)$/.test(mime) ? 'audio'
    : /^video\/(mp4|3gpp)$/.test(mime) ? 'video'
    : 'document';

export const useSetStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; status: ConversationStatus; outcome?: ConversationOutcome; value?: number; tagIds?: string[]; products?: string; items?: { description: string; value: number }[]; notes?: string; closeNote?: string; flowId?: string | null; surveyId?: string | null; closeReasonId?: string; internal?: boolean }) => api(`/conversations/${id}/status`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (_, v) => {
      // sai na hora das listas de outro status (sem esperar o refetch) e a aberta já vê o novo status
      for (const [key] of qc.getQueriesData<Conversation[]>({ queryKey: ['conversations'] })) {
        const filtro = key[1] as { status?: ConversationStatus; everywhere?: boolean; search?: string } | undefined;
        // busca em todas as abas: a conversa continua no resultado, só troca o status
        if (filtro?.everywhere && filtro.search) {
          qc.setQueryData<Conversation[]>(key, (old) => old?.map((c) => (c.id === v.id ? { ...c, status: v.status } : c)));
          continue;
        }
        if (filtro?.status === v.status) continue;
        qc.setQueryData<Conversation[]>(key, (old) => old?.filter((c) => c.id !== v.id));
      }
      qc.setQueryData<Conversation>(['conversation', v.id], (old) => (old ? { ...old, status: v.status } : old));
      invConv(qc, v.id);
    },
  });
};

/** Encerrar vários atendimentos de uma vez. Devolve quantos fecharam e quantos ficaram de fora. */
export const useBulkClose = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { ids: string[]; outcome: ConversationOutcome; tagIds?: string[]; closeReasonId?: string; internal?: boolean }) =>
      api<{ closed: number; ignored: number; /** com pagamento confirmado: encerrar um a um */ withPayment?: number }>('/conversations/bulk/close', { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conversations'] });
      qc.invalidateQueries({ queryKey: ['conversation-counts'] });
    },
  });
};

export interface PlanRow {
  id: string;
  name: string;
  /** em plano anual, o equivalente mensal */
  priceMonth: number;
  priceYear: number | null;
  isFree: boolean;
  billingCycle: BillingCycle;
  /** dias de gratuidade; null em plano gratuito = permanente */
  durationDays: number | null;
  billingModel: 'fixed' | 'usage' | 'hybrid';
  limits: PlanLimits;
  stripePriceId: string | null;
  costMonth: number;
  isActive: boolean;
  subscribers: number;
  /** quantos ainda pagam valor diferente do atual (reajuste pendente ou nunca feito) */
  onOldPrice: number;
  /** data em que o preço atual passa a valer também para quem já assina */
  priceAppliesToExistingAt: string | null;
  /** cobrança configurada no servidor; sem isso "sem Stripe" seria alarme falso */
  billingEnabled?: boolean;
}
export interface PlanInput {
  name: string;
  priceMonth: number;
  priceYear?: number | null;
  isFree?: boolean;
  billingCycle?: BillingCycle;
  durationDays?: number | null;
  costMonth?: number;
  billingModel: 'fixed' | 'usage' | 'hybrid';
  limits: PlanLimits;
  isActive?: boolean;
  /** o que fazer com quem já assina quando o preço muda */
  applyToExisting?: { mode: 'never' | 'scheduled' | 'now'; days?: number };
}

/** Catálogo do dono: inclui inativos e quantos clientes cada plano tem. */
export const useAllPlans = () => useQuery({ queryKey: ['plans-all'], queryFn: () => api<PlanRow[]>('/billing/plans/all') });

const invPlanos = (qc: ReturnType<typeof useQueryClient>) => { qc.invalidateQueries({ queryKey: ['plans-all'] }); qc.invalidateQueries({ queryKey: ['plans'] }); };

export const useCreatePlan = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: PlanInput) => api<PlanRow>('/billing/plans', { method: 'POST', body: JSON.stringify(b) }), onSuccess: () => invPlanos(qc) });
};
export const useUpdatePlan = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, ...b }: PlanInput & { id: string }) => api<PlanRow>(`/billing/plans/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: () => invPlanos(qc) });
};
export const useDeletePlan = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api(`/billing/plans/${id}`, { method: 'DELETE' }), onSuccess: () => invPlanos(qc) });
};

export interface ConversationEvent {
  id: string;
  type: 'claimed' | 'transferred' | 'released' | 'closed' | 'reopened' | 'bot_paused' | 'bot_resumed' | 'department_changed' | 'message_deleted' | 'history_cleared' | 'message_edited' | 'channel_changed';
  actor: { id: string; name: string } | null;
  target: { id: string; name: string } | null;
  fromStatus: ConversationStatus | null;
  toStatus: ConversationStatus | null;
  outcome: ConversationOutcome | null;
  outcomeValue: string | null;
  reason: string | null;
  /** observação livre do resultado `lost` */
  closeNote?: string | null;
  /** encerramento com resultado feito por fluxo: nome do fluxo; o `actor` é o dono que levou o crédito */
  viaFlow?: string | null;
  createdAt: string;
}

/** Histórico do atendimento (auditoria). Só busca quando o painel está aberto. */
export const useConversationEvents = (id: string | null, enabled = true) =>
  useQuery({
    queryKey: ['conversation-events', id],
    queryFn: () => api<ConversationEvent[]>(`/conversations/${id}/events`),
    enabled: !!id && enabled,
  });

/** Ficha do contato (nome, e-mail, endereço, observações). */
export const useUpdateContact = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, ...b }: { contactId: string; name?: string; email?: string; address?: string; document?: string; note1?: string; note2?: string; resubscribe?: true }) => api(`/conversations/contacts/${contactId}`, { method: 'PATCH', body: JSON.stringify(b) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['conversation'] }); qc.invalidateQueries({ queryKey: ['conversations'] }); qc.invalidateQueries({ queryKey: ['contacts-list'] }); },
  });
};
export const useSetContactTags = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, tagIds }: { contactId: string; tagIds: string[] }) => api(`/conversations/contacts/${contactId}/tags`, { method: 'PATCH', body: JSON.stringify({ tagIds }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['conversations'] }); qc.invalidateQueries({ queryKey: ['conversation'] }); },
  });
};

export const useSetTags = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, tagIds }: { id: string; tagIds: string[] }) => api(`/conversations/${id}/tags`, { method: 'PATCH', body: JSON.stringify({ tagIds }) }),
    onSuccess: (_, v) => invConv(qc, v.id),
  });
};

/**
 * Versão no ar, do `GET /health` (`1.4.2+abc1234`; `dev` no ambiente local). `short` é o
 * número ("v1.4.2"), `full` traz o commit. O aviso de versão nova é o `VersionWatcher`.
 */
export const useAppVersion = () =>
  useQuery({
    queryKey: ['app-version'],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/health`, { cache: 'no-store' });
      const { version } = (await r.json()) as { version?: string };
      const v = version || 'dev';
      return { full: v, short: v === 'dev' ? 'dev' : `v${v.split('+')[0]}` };
    },
  });
