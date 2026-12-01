'use client';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, X, WifiOff, Hand, ArrowRightLeft, Undo2, UserRound, Lock, StickyNote, CalendarPlus, Image as ImageIcon, Building2, Trash2, Eraser, EyeOff, Pencil } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { ExemptConfirm } from './ExemptConfirm';
import { AppointmentModal } from '@/components/scheduling/AppointmentModal';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Ticket as TicketIcon } from 'lucide-react';
import { NewTicketModal, type TicketOrigin } from '@/components/tickets/NewTicketModal';
import { useConversationTickets, useTicketOptions, type ConversationTicket } from '@/lib/hooks';
import { ArrowLeft, Send, Clock, CheckCircle2, RotateCcw, History, BotOff, BellOff, FileCheck2, Loader2, Smartphone, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useUI } from '@/lib/store';
import { isFreeChat, useAiStatus, useDepartments, useSetConversationDepartment, useTenantSettings, useConversationEvents, type ConversationEvent } from '@/lib/hooks';
import { DepartmentBadge } from './DepartmentBadge';
import { useNumbers, useSwitchChannel, type NumberItem } from '@/lib/hooks';
import { useConversation, useMessages, useClaim, useTransfer, useTransferTargets, useRelease, useMe, useSendNote, useActiveRun, useStopFlow, botPaused, useSetContactTags, useHasFeature, useContactCard, useSendMessage, useSetStatus, useSetTags, useSetPrimaryTag, useTags, tagsOfKind, useUsage, useMarkRead, useMarkUnread, useCan, useTyping, useDeleteMessage, useClearHistory, useDeleteConversation, uploadFile, useTypingPresence, useQuickReplies, useQueueStatus, useReadNotes, useReviewsByAttendance, mediaTypeOf, mensagensEmOrdem, PAGINA_MENSAGENS, type Message, type Upload, type RecentSticker } from '@/lib/hooks';
import { TagPicker } from './TagPicker';
import { LastCloseBar } from './LastClose';
import { STATUS_META } from './ConversationList';
import { ZoomableAvatar } from './AvatarViewer';
import { OriginBadge } from './OriginBadge';
import { channelOffline } from './ChannelBadge';
import { CopilotBar, SummaryButton } from './Copilot';
import { CloseModal } from './CloseModal';
import { ComposerBar, QuickReplyPopover } from './ComposerBar';
import { useMention } from './MentionSuggest';
import { ImageMarkup } from './ImageMarkup';
import { AttendanceFeedbackModal } from '@/components/feedback/Feedback';
import { BudgetModal, OrcamentosAguardando } from './BudgetModal';
import { ScheduledMessagesBar } from './ScheduledMessages';
import { useAutoResize } from './useAutoResize';
import { QUICK_REPLY_EVENT, type QuickReplyEventDetail } from './quick-reply-event';
import { MESSAGE_EDIT_WINDOW_MS, OWN_MESSAGE_DELETE_WINDOW_MS, SECURE_MEDIA_DEFAULT_HOURS, SECURE_MEDIA_MIMES, SECURE_MEDIA_VALIDITY_HOURS, secureMediaValidityLabel } from '@atendo/shared';
import { useCreateSecureMedia } from '@/lib/hooks';
import { HistorySheet } from './HistorySheet';
import { AudioRecorder } from './AudioRecorder';
import { usePersistedState } from '@/lib/persisted';
import { ContactSheet, ContactSummary } from './ContactSheet';
import { MediaPreview, type Escolhido } from './MediaPreview';
import { MediaViewerModal, type ViewerMedia } from './MediaViewer';
import { ForwardModal } from './ForwardModal';
import { TemplateSendModal } from './TemplateSendModal';
import { useMinuto } from './ConversationList';
import { messagePreview } from '@atendo/shared';
import { formatPhone } from '@/components/ui/PhoneInput';
import { AbasDoEnvio, ColdContactNotice, EditMessageModal } from './ChatPaneParts';
import { Bubble } from './MessageBubble';
import { MarcoDeAtendimento, SeparadorDeDia, SeparadorDeNumero, TicketsDaConversa, TypingBubble, mudouODia, rotuloDoDia } from './TimelineMarkers';
import { resumoDaMensagem, irParaMensagem } from './message-utils';

/** Sem filtro: a API aceita qualquer arquivo (exceto HTML/SVG/JS — ver ACTIVE_CONTENT em media.controller.ts). */
const ACCEPT_ALL = '';

/**
 * `conversationId` por prop = modo embutido (mini-chat do Kanban): não lê nem mexe na seleção
 * e nos filtros da tela de conversas, que é outra página.
 */
export function ChatPane({ conversationId: embeddedId }: { conversationId?: string } = {}) {
  const ui = useUI();
  const embedded = !!embeddedId;
  const conversationId = embeddedId ?? ui.conversationId;
  const { setConversation } = ui;
  const setFilterStatus: typeof ui.setStatus = embedded ? () => undefined : ui.setStatus;
  const conv = useConversation(conversationId).data;
  const me = useMe();
  const tenantSettings = useTenantSettings();
  const claim = useClaim();
  const transfer = useTransfer();
  const release = useRelease();
  const [transferOpen, setTransferOpen] = useState(false);
  // só quem tem acesso ao número da conversa (mesma filial ou "todos os números"); carrega ao abrir o menu
  const transferTargets = useTransferTargets(conversationId ?? '', transferOpen && !!conversationId);
  const [deptOpen, setDeptOpen] = useState(false);
  const departments = useDepartments();
  const setDepartment = useSetConversationDepartment();
  // permissão, não papel (ver ConversationList)
  const podeTransferir = useCan('conversations.transfer_any');
  // assumir/responder atendimento de outra pessoa (padrão do Administrador; os outros, por perfil)
  const podeAssumir = useCan('conversations.take_over');
  // número de envio (docs/troca-de-numero.md): API oficial e QR Code, inclusive de um para o outro
  const podeTrocarNumero = useCan('conversations.switch_number');
  const numeros = useNumbers();
  const trocarCanal = useSwitchChannel();
  const [canalOpen, setCanalOpen] = useState(false);
  const [trocandoPara, setTrocandoPara] = useState<NumberItem | null>(null);
  // fila com distribuição automática e "atendente não puxa": quem não transfere não assume da fila (docs/fila-de-atendimento.md)
  const fila = useQueueStatus();
  const filaTravada = !!fila.data?.enabled && fila.data.lockClaim && !podeTransferir;
  const podeNota = useCan('conversations.internal_note');
  // Apagar (docs/apagar-mensagens.md): a própria mensagem recente qualquer um apaga; o resto é
  // `delete_message`. A API corta de novo — aqui é só para não oferecer o que vai dar 403.
  const podeApagarQualquer = useCan('conversations.delete_message');
  const podeVerApagada = useCan('conversations.view_deleted');
  const podeLimpar = useCan('conversations.delete_chat');
  const [apagando, setApagando] = useState<Message | null>(null);
  const [limpando, setLimpando] = useState(false);
  // atalho da lista de isentos (docs/contatos-isentos.md): mesma permissão da tela da lista
  const podeIsentar = useCan('settings.manage');
  const [isentando, setIsentando] = useState(false);
  const apagar = useDeleteMessage();
  const limpar = useClearHistory();
  const podeExcluir = useCan('conversations.delete_conversation');
  const [excluindo, setExcluindo] = useState(false);
  const excluir = useDeleteConversation();
  const podeApagar = (m: Message) =>
    !m.deletedAt && (podeApagarQualquer || (m.direction === 'out' && !!m.authorId && m.authorId === me.data?.id && Date.now() - new Date(m.createdAt).getTime() < OWN_MESSAGE_DELETE_WINDOW_MS));
  // Editar (docs/editar-mensagens.md): qualquer mensagem de texto enviada pelo número (própria, de
  // colega, do celular, do robô), com a permissão. Na fila a qualquer momento; enviada, só na
  // Evolution e dentro dos 15 min do WhatsApp. A API corta de novo.
  const podeEditarPerfil = useCan('conversations.edit_message');
  const [editando, setEditando] = useState<Message | null>(null);
  const podeEditar = (m: Message) =>
    podeEditarPerfil && !m.deletedAt && !m.internal && m.direction === 'out' && m.type === 'text' && !m.content && m.status !== 'failed'
    // na fila ainda dá em qualquer provider (o texto novo é o que sai); enviada, só Evolution e no prazo
    && (m.status === 'pending' || (conv?.number.provider !== 'meta' && Date.now() - new Date(m.createdAt).getTime() < MESSAGE_EDIT_WINDOW_MS));
  const mine = !!conv && conv.assignee?.id === me.data?.id;
  // contato isento (equipe/diretoria): o dono não trava — quem responde assume (docs/contatos-isentos.md#dono-não-trava)
  // encerrada não é "de ninguém": o `assignee` que sobra é só quem atendeu por último (card,
  // transmissões). Contava como dono e o rodapé dizia "Fulano está atendendo" — quem chegava
  // depois não achava como abrir um atendimento novo (ID Vida Urbana, 26/11/2026)
  const ownedByOther = !!conv && conv.status !== 'closed' && !!conv.assignee && !mine && !conv.ticketExempt;
  // de outra pessoa e sem `conversations.take_over`: só nota interna. Com a permissão o composer
  // fica aberto e responder assume (docs/18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa)
  const travado = ownedByOther && !podeAssumir;
  // Modo nota interna: o composer vira âmbar e o que sai é NOTA (só a equipe vê, nunca vai ao
  // WhatsApp). Vale em qualquer conversa; na de outra pessoa é o único jeito de escrever (cadeado).
  // Texto separado do da resposta: desligar o modo nunca manda a nota para o cliente por engano.
  // Reseta ao trocar de conversa.
  const [modoNota, setModoNota] = useState(false);
  const [textoNota, setTextoNota] = useState('');
  useEffect(() => { setModoNota(false); setTextoNota(''); }, [conversationId]);
  const notaRef = useRef<HTMLTextAreaElement>(null);
  // imagem na nota (print do atendimento, docs/notas-internas.md#imagem): botão, Ctrl+V ou arrastar.
  // Antes de subir, abre o editor para riscar (`ImageMarkup`); o arquivo local fica guardado para
  // marcar de novo sem baixar do storage (o canvas não exporta imagem de outra origem)
  const [imagemNota, setImagemNota] = useState<Upload | null>(null);
  const [arquivoNota, setArquivoNota] = useState<{ blob: Blob; nome: string } | null>(null);
  const [marcando, setMarcando] = useState<{ blob: Blob; nome: string; nova: boolean } | null>(null);
  const [subindoImagem, setSubindoImagem] = useState(false);
  const imagemNotaInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setImagemNota(null); setArquivoNota(null); setMarcando(null); }, [conversationId]);
  function anexarNaNota(file: File | null | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.err(new Error('Na nota interna só vai imagem (print, foto).'));
    // print colado vem sem nome: dá um, para o download fazer sentido
    const nome = file.name && file.name !== 'image.png' ? file.name : `print-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    setMarcando({ blob: file, nome, nova: true });
  }
  async function subirImagemNota(blob: Blob, nome: string) {
    const tipo = blob.type || 'image/png';
    const final = nome.replace(/\.[a-z0-9]+$/i, '') + (tipo === 'image/jpeg' ? '.jpg' : '.png');
    if (blob.size > 10 * 1024 * 1024) return toast.err(new Error('Imagem grande demais para a nota (máx. 10 MB).'));
    setSubindoImagem(true);
    try {
      setImagemNota(await uploadFile(new File([blob], final, { type: tipo })));
      setArquivoNota({ blob, nome: final });
      requestAnimationFrame(() => notaRef.current?.focus());
    } catch (err) {
      toast.err(err);
    } finally {
      setSubindoImagem(false);
    }
  }
  // @menção com sugestão da equipe no campo da nota (docs/notas-internas.md#avisos)
  const mencao = useMention(textoNota, setTextoNota, notaRef);
  // alternar nota ⇄ mensagem não pode tirar a mão do teclado: o campo do modo novo já vem focado.
  // Só na troca (não ao abrir a conversa); o campo do modo novo monta neste render, por isso o rAF
  const notaAntes = useRef(modoNota);
  useEffect(() => {
    if (notaAntes.current === modoNota) return;
    notaAntes.current = modoNota;
    requestAnimationFrame(() => {
      const el = modoNota ? notaRef.current : campoRef.current;
      if (!el) return;
      el.focus();
      // cursor no fim do que já estava escrito, não no começo
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [modoNota]);
  /**
   * Abriu a conversa (lista, Kanban, aviso): o campo já vem focado, para responder sem procurar
   * o mouse. Uma vez por conversa, quando ela carrega; o campo pode nem existir (atendimento de
   * outra pessoa, número desconectado) e aí nada acontece. Em tela de toque não foca: o teclado
   * abriria por cima da conversa que a pessoa só queria ler.
   */
  const focouEm = useRef<string | null>(null);
  const carregou = !!conv;
  useEffect(() => {
    if (!conversationId || !carregou || focouEm.current === conversationId) return;
    focouEm.current = conversationId;
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) return;
    requestAnimationFrame(() => {
      const el = (modoNota ? notaRef.current : campoRef.current) ?? notaRef.current;
      if (!el || el.disabled) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, carregou]);
  // orçamento (docs/orcamentos.md): atalho na linha das abas; o link entra no campo da MENSAGEM
  const [orcando, setOrcando] = useState(false);
  // Alt+N liga/desliga. `code`, não `key`: no Mac Alt+N é tecla morta ("˜")
  useEffect(() => {
    if (!podeNota) return;
    const h = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyN') return;
      e.preventDefault();
      setModoNota((v) => !v);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [podeNota]);
  const sendNote = useSendNote(conversationId);
  const noteMode = podeNota && modoNota;
  const activeRun = useActiveRun(conversationId);
  const stopFlow = useStopFlow();
  const sched = useHasFeature('scheduling');
  const ai = useAiStatus();
  const [scheduling, setScheduling] = useState(false);
  const [closing, setClosing] = useState(false);
  const [historico, setHistorico] = useState(false);
  const [fichaAberta, setFichaAberta] = useState(false);
  const card = useContactCard(conv?.contact.id ?? null, sched.has);
  const tags = useTags();
  const messages = useMessages(conversationId);
  const mensagens = useMemo(() => mensagensEmOrdem(messages.data), [messages.data]);
  // conversa que já trocou de número (docs/troca-de-numero.md): divisor onde o número muda entre
  // uma mensagem e a seguinte (notas não contam) e o nome do número em cada trecho
  const nomeDoNumero = useMemo(() => new Map((numeros.data ?? []).map((n) => [n.id, n.label])), [numeros.data]);
  const trocasDeNumero = useMemo(() => {
    const out = new Map<string, string>();
    if (!conv?.channelChangedAt) return out;
    let anterior: string | null = null;
    for (const m of mensagens) {
      if (m.internal || !m.numberId) continue;
      if (anterior && anterior !== m.numberId) out.set(m.id, m.numberId);
      anterior = m.numberId;
    }
    return out;
  }, [mensagens, conv?.channelChangedAt]);
  // tickets que nasceram desta conversa (docs/tickets.md#aberto-de-uma-conversa)
  const temTickets = useHasFeature('tickets').has;
  const podeAbrirTicket = useCan('tickets.create') && temTickets;
  const ticketsDaConversa = useConversationTickets(conversationId, temTickets);
  const [ticketDe, setTicketDe] = useState<TicketOrigin | null>(null);
  const ticketOpts = useTicketOptions(!!ticketDe);
  /** mensagem → tickets abertos a partir dela (selo na bolha) */
  const ticketsPorMensagem = useMemo(() => {
    const m = new Map<string, ConversationTicket[]>();
    for (const t of ticketsDaConversa.data ?? []) if (t.messageId) m.set(t.messageId, [...(m.get(t.messageId) ?? []), t]);
    return m;
  }, [ticketsDaConversa.data]);
  const abrirTicket = (msg?: Message) => conv && setTicketDe({
    conversationId: conv.id,
    contato: conv.contact.name ?? formatPhone(conv.contact.phone),
    ...(msg && { messageId: msg.id, trecho: messagePreview(msg) }),
  });
  // "Ver na conversa" do ticket: carrega páginas antigas até achar a mensagem e rola até ela
  const jumpTo = useUI((s) => s.jumpTo);
  const clearJump = useUI((s) => s.clearJump);
  const paginasDoPulo = useRef(0);
  useEffect(() => {
    if (!jumpTo || !conversationId || jumpTo.conversationId !== conversationId || messages.isLoading) return;
    if (mensagens.some((m) => m.id === jumpTo.messageId)) {
      paginasDoPulo.current = 0;
      clearJump();
      // depois do "rola para o fim" da primeira carga
      setTimeout(() => irParaMensagem(jumpTo.messageId, 'origem'), 350);
      return;
    }
    if (messages.hasNextPage && paginasDoPulo.current < 30) {
      if (!messages.isFetchingNextPage) { paginasDoPulo.current++; void messages.fetchNextPage(); }
      return;
    }
    paginasDoPulo.current = 0;
    clearJump();
    toast.ok('A mensagem de origem não está mais na conversa — o retrato dela fica no ticket.');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage à página carregada, não à identidade do hook
  }, [jumpTo, conversationId, mensagens, messages.isLoading, messages.hasNextPage, messages.isFetchingNextPage]);
  // cada encerramento fecha um atendimento: vira divisória entre as mensagens, para saber onde um
  // termina e o próximo começa (a mesma janela que a auditoria de Relatórios usa)
  const eventos = useConversationEvents(conversationId ?? null);
  const encerramentos = useMemo(() => (eventos.data ?? []).filter((e) => e.type === 'closed').sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [eventos.data]);
  /** encerramentos entre a mensagem anterior e esta; antes da 1ª carregada só se não houver página anterior */
  const encerradosAntes = (anterior: Message | undefined, atual: Message) => encerramentos.filter((e) => e.createdAt <= atual.createdAt && (anterior ? e.createdAt > anterior.createdAt : !messages.hasNextPage));
  // feedback do gestor pela linha "Atendimento encerrado" (docs/feedback-de-atendimento.md#onde-dar)
  const podeFeedback = useCan('reviews.manage');
  const feedbacksPorAtendimento = useReviewsByAttendance(encerramentos.map((e) => e.id), podeFeedback).data;
  const [feedbackDe, setFeedbackDe] = useState<ConversationEvent | null>(null);
  const marcoFeedback = (e: ConversationEvent) =>
    podeFeedback && e.actor && e.actor.id !== me.data?.id ? { onFeedback: () => setFeedbackDe(e), feedbacks: feedbacksPorAtendimento?.[e.id] ?? 0 } : {};
  const ultima = mensagens[mensagens.length - 1];
  // o canal mostrado na tela vai junto: se a conversa mudou de número, a API recusa (409) em vez de enviar
  const send = useSendMessage(conversationId, conv?.number.id);
  // janela de 24h da Meta: o relógio da lista re-renderiza para a barra aparecer quando ela fecha
  const agora = useMinuto();
  const [enviandoTemplate, setEnviandoTemplate] = useState(false);
  // gravando: a linha inteira vira a gravação, como no WhatsApp
  const [gravando, setGravando] = useState(false);
  const setStatus = useSetStatus();
  const setTags = useSetTags();
  const setPrimary = useSetPrimaryTag();
  const setContactTags = useSetContactTags();
  const usage = useUsage();
  const [text, setText] = useState('');
  /** `/` digitado no campo abre as respostas rápidas; guarda onde estava, para devolver a barra no Esc */
  const [barra, setBarra] = useState<number | null>(null);
  const rapidas = useQuickReplies();
  const temRapidas = (rapidas.data ?? []).some((f) => f.replies.length > 0);
  useEffect(() => setBarra(null), [conversationId]);
  // "digitando…" no WhatsApp do contato enquanto o atendente escreve (começo e fim)
  const presenca = useTypingPresence(conversationId);
  // quantos caracteres do campo foram digitados de verdade: o resto (resposta rápida inserida,
  // colado) ganha "digitando…" simulado na entrega — senão chega ao contato do nada
  const digitados = useRef(0);
  useEffect(() => { digitados.current = 0; }, [conversationId]);
  const [attachment, setAttachment] = useState<Upload | null>(null);
  const [uploading, setUploading] = useState(false);
  // foto protegida (docs/foto-protegida.md): a mídia vai por link com validade, não pelo WhatsApp.
  // A escolha fica lembrada; a validade volta ao padrão (1 dia) a cada anexo
  const protegidaLigada = useUI((s) => s.securePhotos);
  const setProtegida = useUI((s) => s.setSecurePhotos);
  const [validade, setValidade] = useState<number>(SECURE_MEDIA_DEFAULT_HOURS);
  useEffect(() => { setValidade(SECURE_MEDIA_DEFAULT_HOURS); }, [attachment?.key]);
  const criarProtegida = useCreateSecureMedia();
  const podeProteger = !!attachment && (SECURE_MEDIA_MIMES as readonly string[]).includes(attachment.mimeType);
  const protegida = podeProteger && protegidaLigada;
  // arquivo escolhido ainda NÃO enviado: fica na prévia até a pessoa confirmar
  const [previa, setPrevia] = useState<File | null>(null);
  // imagens e vídeos desta conversa, na ordem em que aparecem: as setas do visualizador andam por eles
  // a foto/vídeo do status respondido entra antes da mensagem: é o que ela está respondendo
  const midias: ViewerMedia[] = mensagens.filter((m) => !m.deletedAt).flatMap((m) => [
    ...(m.quoted?.mediaUrl ? [{ url: m.quoted.mediaUrl, nome: 'Status respondido', tipo: m.quoted.mediaType ?? 'image' } as ViewerMedia] : []),
    ...(['image', 'sticker', 'video'].includes(m.type) && m.mediaUrl ? [{ url: m.mediaUrl, nome: m.mediaName, tipo: m.type === 'video' ? 'video' : 'image' } as ViewerMedia] : []),
  ]);
  const [vendoMidia, setVendoMidia] = useState<string | null>(null);
  const indiceMidia = midias.findIndex((i) => i.url === vendoMidia);
  const fileRef = useRef<HTMLInputElement>(null);
  const [accept, setAccept] = useState(ACCEPT_ALL);
  /**
   * Assinatura: o nome de quem atende vai na frente da mensagem.
   *
   * Em número de empresa, quem lê não sabe com quem está falando — e trocar de atendente no
   * meio do atendimento fica invisível. Fica guardado por navegador, porque é preferência de
   * quem atende, não configuração da empresa.
   */
  const [assinandoPref, setAssinando] = usePersistedState('assinar-mensagens', false);
  // a empresa pode exigir (Configurações → Atendimento): aí fica ligada e o botão trava
  const assinaturaObrigatoria = !!tenantSettings.data?.requireSignature;
  const assinando = assinandoPref || assinaturaObrigatoria;
  const campoRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(campoRef);
  useAutoResize(notaRef);
  /** mensagem que está sendo respondida (citação), como no WhatsApp */
  const [respondendo, setRespondendo] = useState<Message | null>(null);
  const [encaminhando, setEncaminhando] = useState<Message | null>(null);
  /** resposta rápida escolhida, a enviar no próximo render (com a assinatura/estado atuais) */
  const [rapida, setRapida] = useState<(QuickReplyEventDetail & { key: string }) | null>(null);
  useEffect(() => setRapida(null), [conversationId]);
  /** o composer está no modo de responder ao contato? (senão a resposta rápida só entra no campo) */
  const podeResponderRef = useRef(false);

  /** Insere no ponto do cursor, não no fim: emoji e menção entram no meio da frase. */
  function inserirNoTexto(trecho: string) {
    const el = campoRef.current;
    if (!el) return setText((t) => (t ? `${t} ` : '') + trecho);
    const ini = el.selectionStart ?? el.value.length;
    const fim = el.selectionEnd ?? ini;
    setText((t) => t.slice(0, ini) + trecho + t.slice(fim));
    requestAnimationFrame(() => {
      el.focus();
      const pos = ini + trecho.length;
      el.setSelectionRange(pos, pos);
    });
  }
  const bottomRef = useRef<HTMLDivElement>(null);
  const rolagemRef = useRef<HTMLDivElement>(null);
  /** altura do conteúdo antes de buscar o passado, para devolver a pessoa ao mesmo ponto */
  const alturaAntes = useRef(0);
  /** colado no fim? Falso quando a pessoa subiu para ler o passado. */
  const noFim = useRef(true);
  /** último scrollTop visto em `aoRolar`, para saber se a rolagem subiu ou desceu */
  const ultimaPosicao = useRef(0);
  /** selo flutuante "Hoje"/"Ontem"/"17/10" no topo enquanto a pessoa rola (some parado) */
  const [diaFlutuante, setDiaFlutuante] = useState<string | null>(null);
  const someDia = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** conversa que já foi levada ao fim ao abrir — trocar de conversa sempre recomeça lá embaixo */
  const conversaAberta = useRef<string | null>(null);
  /** id da última mensagem já posicionada: mudou = chegou mensagem nova (rola suave) */
  const ultimaMsg = useRef<string | undefined>(undefined);
  /** até quando há uma rolagem suave em curso; o ResizeObserver acompanha suave nesse intervalo */
  const suaveAte = useRef(0);
  /**
   * O container de rolagem só existe com a conversa carregada (ver o `if (!conv)` abaixo), e
   * conversa e mensagens são consultas separadas. Se as mensagens chegam primeiro, os efeitos
   * de rolagem rodam sem container e não rodam de novo quando ele aparece — o chat abria no
   * topo. Entrar nas dependências faz eles rodarem quando o container monta.
   */
  const temContainer = !!conv;
  const typing = useTyping(conversationId);

  /** Abre o seletor já filtrado pelo tipo escolhido no atalho. */
  function pick(tipos: string) {
    setAccept(tipos);
    // espera o React aplicar o accept antes de abrir o seletor do sistema
    setTimeout(() => fileRef.current?.click(), 0);
  }

  /** Áudio gravado passa pela mesma prévia: dá para ouvir antes de mandar. */
  function sendRecorded(file: File) {
    setPrevia(file);
  }

  /** Escolher arquivo NÃO envia: abre a prévia. Antes, subia direto e a pessoa só via que
   *  tinha escolhido o arquivo errado depois de mandar — e aí já era mensagem gasta. */
  function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setPrevia(file);
  }

  /** Ctrl/Cmd+V com imagem no clipboard: vai para a mesma prévia do anexo. Texto cola normal. */
  function colar(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
    if (!img) return;
    e.preventDefault();
    // print colado vem como "image.png": dá um nome que diga de quando é
    setPrevia(img.name && img.name !== 'image.png' ? img : new File([img], `imagem-${Date.now()}.${img.type.split('/')[1] || 'png'}`, { type: img.type }));
  }

  /**
   * Foto protegida (docs/foto-protegida.md): guarda o arquivo atrás de um link com validade e
   * envia só o texto genérico com o link. A legenda vai para a página, nunca para o WhatsApp.
   */
  async function enviarProtegida(up: Pick<Upload, 'key' | 'mimeType' | 'fileName'>, caption: string, validHours: number, extra: { quotedExternalId?: string } = {}) {
    // a frase vem pronta da API (a da empresa, em Configurações, ou a padrão)
    const sm = await criarProtegida.mutateAsync({ conversationId: conv!.id, mediaKey: up.key, mimeType: up.mimeType, fileName: up.fileName, caption: caption.trim() || undefined, validHours });
    const aviso = assinar(sm.text);
    await send.mutateAsync({ type: 'text', text: aviso, ...extra, simulateTypingChars: aviso.length, idempotencyKey: crypto.randomUUID() });
  }

  /** Confirmou na prévia: sobe o arquivo (já com os rabiscos, se houver) e envia. */
  async function enviarDaPrevia({ file, caption, secureHours }: Escolhido) {
    setUploading(true);
    try {
      const up = await uploadFile(file);
      setPrevia(null);
      if (secureHours) await enviarProtegida(up, caption, secureHours);
      else await send.mutateAsync({ type: mediaTypeOf(up.mimeType), mediaKey: up.key, text: caption || undefined, media: { url: up.url, mimeType: up.mimeType, fileName: up.fileName }, simulateTypingChars: (caption ?? '').length, idempotencyKey: crypto.randomUUID() });
    } catch (err) {
      toast.err(err); // a prévia continua aberta: o arquivo escolhido não se perde no erro
    } finally {
      setUploading(false);
    }
  }

  // trocar de conversa recomeça: a próxima leva de mensagens é de outra pessoa
  // (a posição de rolagem é recomeçada no useLayoutEffect abaixo, que roda antes deste)
  useEffect(() => { setRespondendo(null); }, [conversationId]);
  // anexo entrou no campo (documento, resposta rápida com mídia) ou a prévia fechou (enviou/cancelou):
  // o campo da mensagem volta a ter o teclado — legenda ou próxima mensagem sem precisar clicar
  useEffect(() => { if (attachment) requestAnimationFrame(() => campoRef.current?.focus()); }, [attachment]);
  const tinhaPrevia = useRef(false);
  useEffect(() => {
    if (previa) { tinhaPrevia.current = true; return; }
    if (tinhaPrevia.current) { tinhaPrevia.current = false; requestAnimationFrame(() => campoRef.current?.focus()); }
  }, [previa]);

  /**
   * Abriu a conversa = leu. Dispara uma vez por conversa aberta; mensagem que chegar depois,
   * com a conversa já na tela, também entra como lida — é o que o atendente espera, já que
   * ele está olhando para ela.
   */
  const marcarLida = useMarkRead();
  const marcarNaoLida = useMarkUnread();
  /**
   * Não lida a partir de uma mensagem recebida. A conversa fecha (fora do Kanban): aberta, o
   * efeito abaixo a marcaria como lida de novo na próxima mensagem que chegasse.
   */
  const naoLidaDaqui = (m: Message) => {
    if (!conversationId) return;
    marcarNaoLida.mutateAsync({ id: conversationId, messageId: m.id })
      .then(() => toast.ok('Marcada como não lida'))
      .catch(toast.err);
    if (!embedded) setConversation(null);
  };
  useEffect(() => {
    if (!conversationId) return;
    marcarLida.mutate(conversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, mensagens.length]);
  // nota interna para mim ainda não lida (docs/notas-internas.md#leitura): abriu a conversa = leu
  const lerNotas = useReadNotes();
  const eu = me.data?.id;
  const notaPendente = !!eu && mensagens.some((m) => m.internal && m.noteReceipts?.some((r) => r.userId === eu && !r.readAt));
  useEffect(() => {
    if (conversationId && notaPendente && !lerNotas.isPending) lerNotas.mutate(conversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, notaPendente]);

  /**
   * Manter o fim da conversa à vista.
   *
   * Rolar uma vez quando as mensagens chegam **não basta**: as bolhas crescem depois, quando a
   * imagem carrega e o player de áudio monta, e o chat terminava parado lá em cima. Por isso
   * quem decide é um ResizeObserver — enquanto a pessoa estiver no fim, qualquer crescimento
   * do conteúdo rola junto. Quem subiu para ler o passado não é arrastado para baixo porque o
   * contato respondeu.
   */
  useEffect(() => {
    const el = rolagemRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      if (alturaAntes.current) return; // restauração de página antiga manda neste quadro
      if (!noFim.current) return;
      // no meio de uma rolagem suave, só corrige o destino; senão o salto instantâneo a cortaria
      if (performance.now() < suaveAte.current) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      else el.scrollTop = el.scrollHeight;
    });
    obs.observe(el);
    for (const filho of Array.from(el.children)) obs.observe(filho);
    return () => obs.disconnect();
  }, [conversationId, mensagens.length, temContainer]);

  /**
   * Para onde a tela vai quando a lista muda, antes da pintura (`useLayoutEffect`, senão o
   * salto aparece):
   *  - carregou o passado: devolver a pessoa ao mesmo ponto. A altura foi medida antes do
   *    pedido, e a diferença é exatamente o que entrou acima;
   *  - abriu/trocou de conversa: ir para o fim na hora, esquecendo onde a anterior estava.
   *    Isso fica aqui, e não num useEffect, porque efeitos comuns rodam depois deste — com o
   *    `noFim` velho da conversa anterior a nova abria parada no meio;
   *  - chegou mensagem com a pessoa no fim: rolar suave até ela. Quem está lendo o passado
   *    fica onde está.
   *
   * O ResizeObserver acima não cobre este caso: ele só reage a mudança de tamanho, e aqui
   * as bolhas estão sendo criadas, não redimensionadas.
   */
  useLayoutEffect(() => {
    const el = rolagemRef.current;
    if (!el) return;
    const ultima = mensagens[mensagens.length - 1]?.id;
    if (conversaAberta.current !== conversationId) {
      noFim.current = true;
      alturaAntes.current = 0;
      if (!mensagens.length) return; // ainda carregando: rola quando as mensagens chegarem
      conversaAberta.current = conversationId;
      ultimaMsg.current = ultima;
      el.scrollTop = el.scrollHeight;
      ultimaPosicao.current = el.scrollTop;
      return;
    }
    if (alturaAntes.current) {
      el.scrollTop = el.scrollHeight - alturaAntes.current;
      alturaAntes.current = 0;
      return;
    }
    const chegouNova = ultima !== ultimaMsg.current;
    ultimaMsg.current = ultima;
    if (!noFim.current) return;
    if (chegouNova) {
      suaveAte.current = performance.now() + 500;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [conversationId, mensagens, temContainer]);

  // o balão de "digitando" entra no fim da lista: acompanha se a pessoa já estava lá
  useLayoutEffect(() => {
    const el = rolagemRef.current;
    if (el && noFim.current) el.scrollTop = el.scrollHeight;
  }, [typing?.state]);

  function aoRolar() {
    const el = rolagemRef.current;
    if (!el) return;
    const subiu = el.scrollTop < ultimaPosicao.current - 1;
    ultimaPosicao.current = el.scrollTop;
    const pertoDoFim = el.scrollHeight - el.scrollTop - el.clientHeight < 150;
    // Só a pessoa rola para cima; a rolagem automática sempre desce. Por isso descer nunca
    // solta o chat do fim: uma imagem que carrega entre o `scrollTop = scrollHeight` e este
    // evento aumenta a distância até o fim e, antes, desligava o acompanhamento.
    noFim.current = subiu ? pertoDoFim : noFim.current || pertoDoFim;
    marcarDiaNoTopo(el);
    // perto do topo = a pessoa está indo para trás na conversa: busca a página anterior
    if (el.scrollTop > 160 || !messages.hasNextPage || messages.isFetchingNextPage) return;
    alturaAntes.current = el.scrollHeight;
    void messages.fetchNextPage();
  }

  /**
   * Como no WhatsApp: rolando, um selo no topo diz de que dia são as mensagens que estão lá em
   * cima. É o último separador de dia que já passou do topo; parado por 1,2s, o selo some.
   */
  function marcarDiaNoTopo(el: HTMLDivElement) {
    const topo = el.getBoundingClientRect().top + 8;
    let dia: string | null = null;
    for (const sep of el.querySelectorAll<HTMLElement>('[data-dia]')) {
      if (sep.getBoundingClientRect().top > topo) break;
      dia = sep.dataset.dia ?? null;
    }
    setDiaFlutuante(dia ? rotuloDoDia(dia) : null);
    clearTimeout(someDia.current);
    someDia.current = setTimeout(() => setDiaFlutuante(null), 1200);
  }
  useEffect(() => () => clearTimeout(someDia.current), []);
  useEffect(() => setDiaFlutuante(null), [conversationId]);

  // permite que o painel de respostas rápidas insira texto no composer
  useEffect(() => {
    const h = (e: Event) => setText((t) => (t ? `${t} ` : '') + (e as CustomEvent<string>).detail);
    window.addEventListener('atendo:insert-text', h);
    return () => window.removeEventListener('atendo:insert-text', h);
  }, []);

  // resposta rápida com anexo: entra como arquivo + legenda, ainda revisável antes de enviar
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<Upload & { caption?: string }>).detail;
      setAttachment({ key: d.key, url: d.url, mimeType: d.mimeType, fileName: d.fileName, size: d.size });
      if (d.caption) setText(d.caption);
    };
    window.addEventListener('atendo:insert-media', h);
    return () => window.removeEventListener('atendo:insert-media', h);
  }, []);

  /**
   * Resposta rápida escolhida: sai na hora (a contagem com Cancelar/Editar foi retirada).
   * Fora do modo de responder (nota interna, número caído…), só entra no campo como antes.
   */
  /**
   * Assinatura do atendente (`*Nome:*` na 1ª linha) quando ligada. Um ponto só para o campo e
   * para a resposta rápida — antes a rápida saía pelo timer sem passar por aqui e ia sem nome.
   */
  const assinar = (t: string) => (assinando && t.trim() ? `*${me.data?.name ?? ''}:*\n${t.trim()}` : t.trim());
  /** Orçamento e link de pagamento (docs/orcamentos.md): saem direto, pelo mesmo envio do campo. */
  const enviarTexto = (t: string) => {
    const texto = assinar(t);
    return send.mutateAsync({ type: 'text', text: texto, simulateTypingChars: texto.length, idempotencyKey: crypto.randomUUID() });
  };
  // o atalho do orçamento destaca o que o cliente aprovou (forma de pagamento e, com mais de um, o número)
  const ultimaDoContato = useMemo(() => [...mensagens].reverse().find((m) => m.direction === 'in')?.text ?? null, [mensagens]);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<QuickReplyEventDetail>).detail;
      if (!podeResponderRef.current) {
        if (d.media) setAttachment(d.media);
        setText((t) => (d.media ? d.text : (t ? `${t} ` : '') + d.text));
        return;
      }
      setRapida({ ...d, key: crypto.randomUUID() });
    };
    window.addEventListener(QUICK_REPLY_EVENT, h);
    return () => window.removeEventListener(QUICK_REPLY_EVENT, h);
  }, []);

  useEffect(() => {
    if (!rapida) return;
    setRapida(null);
    const r = rapida;
    const input = r.pixKeyId
      ? { type: 'text', pixKeyId: r.pixKeyId } as const
      : r.media
      ? { type: mediaTypeOf(r.media.mimeType), mediaKey: r.media.key, text: assinar(r.text) || undefined, media: { url: r.media.url, mimeType: r.media.mimeType, fileName: r.media.fileName } } as const
      : { type: 'text', text: assinar(r.text) } as const;
    // resposta rápida ninguém digitou: "digitando…" simulado pelo tamanho do texto
    send.mutateAsync({ ...input, simulateTypingChars: r.text.trim().length, idempotencyKey: r.key }).catch((err) => {
      // não perde o texto: volta para o campo para revisar e mandar de novo
      if (r.media) setAttachment(r.media);
      setText(r.text);
      toast.err(err);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só a resposta escolhida dispara o envio
  }, [rapida]);

  if (!conv) {
    return (
      <div className="flex-1 grid place-items-center chat-bg">
        <div className="text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-accent/10 text-accent grid place-items-center mb-3"><Send size={20} /></div>
          <p className="font-display font-semibold text-ink">{embedded ? 'Carregando conversa…' : 'Selecione uma conversa'}</p>
          {!embedded && <p className="text-sm text-muted mt-1">A fila à esquerda está separada por status: aguardando, em atendimento e encerrado.</p>}
        </div>
      </div>
    );
  }

  // mesma decisão do envio na API (unidade do plano: mensagens ou conversas) — não recalcular aqui
  const quotaHit = !!usage.data?.quota?.blocked;
  const numberOffline = channelOffline(conv.number);
  /** API oficial e o contato não escreve há 24h: texto livre seria recusado, só template */
  const janelaFechada = conv.number.provider === 'meta' && (!conv.lastInboundAt || agora - Date.parse(conv.lastInboundAt) >= 24 * 60 * 60 * 1000);
  /** QR e o contato não escreve há 24h: responder gasta uma vaga de contato frio do número */
  // trocar o número de envio (docs/troca-de-numero.md): conversa aberta, de quem troca (ou
  // livre/isenta, ou quem assume a dos outros), para qualquer número conectado — API oficial ou
  // QR Code. A API confere tudo de novo
  const opcoesDeCanal = conv.status !== 'closed' && !conv.contact.isGroup
    ? (numeros.data ?? []).filter((n) => n.isActive && n.status === 'connected' && n.id !== conv.number.id)
    : [];
  const podeMexerNoCanal = podeTrocarNumero && opcoesDeCanal.length > 0 && (mine || !!conv.ticketExempt || (ownedByOther && podeAssumir));
  // mostra por onde está saindo sempre que a conversa já trocou (mesmo sem poder trocar)
  const mostraCanal = podeMexerNoCanal || !!conv.channelChangedAt;
  const contatoFrio = conv.number.provider !== 'meta' && (!conv.lastInboundAt || agora - Date.parse(conv.lastInboundAt) >= 24 * 60 * 60 * 1000);
  const primaryTag = conv.tags.find((t) => t.isPrimary)?.tag;
  /** quem aparece como autor da citação recebida e na faixa "Respondendo a …" */
  const nomeContato = conv.contact.name ?? formatPhone(conv.contact.phone);
  // conversa de outra pessoa: sem permissão para assumir, ninguém responde por ela (a API recusa) — só nota interna
  podeResponderRef.current = !noteMode && !travado && !numberOffline && !quotaHit && conv.status !== 'closed';
  /** atalho para a nota nas barras em que não dá para responder (encerrada, número caído, cota) */
  const botaoNota = podeNota && (
    <button type="button" onClick={() => setModoNota(true)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-warn-ink bg-warn-soft hover:bg-warn-soft/70 whitespace-nowrap" title="Nota interna — só a equipe vê (Alt+N)"><StickyNote size={13} /> Nota interna</button>
  );

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    presenca.parar();
    if (noteMode) {
      const nota = textoNota.trim();
      const imagem = imagemNota;
      if ((!nota && !imagem) || sendNote.isPending || subindoImagem) return;
      setTextoNota('');
      setImagemNota(null);
      try {
        await sendNote.mutateAsync({ text: nota, image: imagem });
      } catch (err) {
        setTextoNota(nota);
        setImagemNota(imagem);
        toast.err(err);
      }
      return;
    }
    const t = assinar(text);
    if ((!t && !attachment) || send.isPending || criarProtegida.isPending) return;
    const att = attachment;
    // sobre o texto do campo, não o assinado: a assinatura (*Nome:*) não conta como "não digitado"
    const naoDigitado = Math.max(0, text.trim().length - digitados.current);
    digitados.current = 0;
    const simular = naoDigitado > 0 || (att && !t) ? { simulateTypingChars: naoDigitado } : {};
    setText('');
    setAttachment(null);
    // uma chave por envio: se a requisição repetir (rede, clique duplo), a API devolve a mesma mensagem
    const idempotencyKey = crypto.randomUUID();
    try {
      // citação segue o id do provider: é ele que o WhatsApp entende do outro lado
      const citando = respondendo?.externalId ? { quotedExternalId: respondendo.externalId } : {};
      if (att && protegida) {
        await enviarProtegida(att, text, validade, citando);
      } else if (att) {
        await send.mutateAsync({ type: mediaTypeOf(att.mimeType), mediaKey: att.key, text: t || undefined, media: { url: att.url, mimeType: att.mimeType, fileName: att.fileName }, ...citando, ...simular, idempotencyKey });
      } else {
        await send.mutateAsync({ type: 'text', text: t, ...citando, ...simular, idempotencyKey });
      }
      setRespondendo(null);
      // Responder NÃO troca a aba da lista. Trocava para "Em atendimento" para a conversa não
      // sumir de "Aguardando" — mas lá só estava ela: depois de restaurar o histórico (tudo
      // volta para a fila), cada resposta "apagava" a lista inteira. Quem segura a conversa
      // aberta na tela agora é a própria lista (ConversationList → `fixada`).
    } catch (err) {
      setText(t);
      setAttachment(att);
      toast.err(err);
    }
  }

  /** Figurinha recente (seletor do campo): reenvia o mesmo arquivo, sem texto. */
  async function enviarFigurinha(f: RecentSticker) {
    if (send.isPending) return;
    const citando = respondendo?.externalId ? { quotedExternalId: respondendo.externalId } : {};
    try {
      await send.mutateAsync({ type: 'sticker', mediaKey: f.key, media: { url: f.key, mimeType: 'image/webp' }, ...citando, simulateTypingChars: 0, idempotencyKey: crypto.randomUUID() });
      setRespondendo(null);
    } catch (err) {
      toast.err(err);
    }
  }

  return (
    <>
      {/* Cabeçalho: contato, tags, ações de status.
          `flex-wrap`: a largura aqui não depende do tamanho da tela, e sim de o painel da
          direita estar aberto — com ele aberto as ações estouravam e o "Encerrar" ficava
          escondido atrás da borda do painel. Quebrar linha adapta à largura real; esconder
          botão por breakpoint não resolveria, porque o breakpoint não sabe do painel. */}
      <header className="bg-panel border-b border-line px-3 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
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
          <Button size="sm" icon={<Hand size={14} />} loading={claim.isPending} loadingText="Assumindo…" onClick={() => claim.mutateAsync(conv.id).then(() => { toast.ok('Você assumiu este atendimento'); setFilterStatus('in_progress', true); }).catch(toast.err)} title="Assumir atendimento">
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

      <ContactSummary contact={conv.contact} onOpen={() => setFichaAberta(true)} />
      {fichaAberta && <ContactSheet contact={conv.contact} onClose={() => setFichaAberta(false)} />}

      {/* Ficha de agendamento do contato */}
      {sched.has && card.data && (card.data.upcoming.length > 0 || card.data.visits > 0) && (
        <div className="bg-panel border-b border-line px-3 py-1 text-[11.5px] text-muted flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span>💈 {card.data.visits} visita{card.data.visits === 1 ? '' : 's'}{card.data.last ? ` · última ${new Date(card.data.last.startAt).toLocaleDateString('pt-BR')} (${card.data.last.service.name})` : ''}</span>
          {card.data.upcoming.map((a) => <span key={a.id} className="text-ink">Próximo: <b>{new Date(a.startAt).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</b> · {a.service.name} com {a.professional.name}{a.status === 'confirmed' ? ' ✅' : ''}</span>)}
        </div>
      )}

      {/* Fluxo de automação rodando */}
      {activeRun.data && (
        <div className="bg-accent-soft border-b border-accent/20 px-3 py-1.5 text-xs text-accent-ink flex items-center gap-2">
          <span className="animate-pulse">🤖</span>
          <span className="flex-1 truncate">Fluxo <b>{activeRun.data.flow.name}</b> está atendendo{activeRun.data.status === 'waiting' && activeRun.data.waitUntil ? ` · aguardando até ${new Date(activeRun.data.waitUntil).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : activeRun.data.status === 'waiting' ? ' · esperando resposta do contato' : ''}</span>
          <Button size="sm" variant="ghost" loading={stopFlow.isPending} onClick={() => conversationId && stopFlow.mutateAsync(conversationId).then(() => toast.ok('Fluxo parado — a conversa é sua')).catch(toast.err)}>Parar e assumir</Button>
        </div>
      )}

      {/* último encerramento (resultado + motivo), acima das tags */}
      <LastCloseBar conv={conv} />

      {/* Tags: do atendimento (transitórias — saem ao encerrar e ficam no histórico) e da pessoa (valem para sempre) */}
      <div className="bg-panel border-b border-line px-3 py-1 grid sm:grid-cols-2 gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-faint shrink-0 w-14" title="Tags de transição deste atendimento — saem ao encerrar (ficam no histórico do atendimento)">Conversa</span>
          <div className="flex-1 min-w-0"><TagPicker compact exclusive tags={tagsOfKind(tags.data, 'transition', conv.tags.map((t) => t.tag.id))} value={conv.tags.map((t) => t.tag.id)} onChange={(ids) => setTags.mutate({ id: conv.id, tagIds: ids })} primaryId={primaryTag?.id ?? null} onPrimary={(tagId) => setPrimary.mutateAsync({ id: conv.id, tagId }).catch(toast.err)} placeholder="Adicionar tag" /></div>
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-faint shrink-0 w-14" title="Tags permanentes da pessoa — valem em todas as conversas dela">📌 Contato</span>
          <div className="flex-1 min-w-0"><TagPicker compact exclusive tags={tagsOfKind(tags.data, 'permanent', (conv.contact.tags ?? []).map((t) => t.tag.id))} value={(conv.contact.tags ?? []).map((t) => t.tag.id)} onChange={(ids) => setContactTags.mutate({ contactId: conv.contact.id, tagIds: ids })} placeholder="Tag permanente" /></div>
        </div>
      </div>

      {/* Mensagens */}
      <div ref={rolagemRef} onScroll={aoRolar} className="flex-1 overflow-y-auto chat-bg px-4 py-2.5 space-y-1 scrollbar-thin">
        <div aria-hidden className="sticky top-0 z-10 h-0 flex justify-center pointer-events-none">
          <span className={cn('mt-1 text-[11px] font-semibold uppercase tracking-wider text-ink bg-panel rounded-full px-3 py-1 shadow-md border border-line transition-opacity duration-300', diaFlutuante ? 'opacity-100' : 'opacity-0')}>{diaFlutuante ?? ' '}</span>
        </div>
        {messages.isFetchingNextPage && <div className="py-2 text-center text-[11.5px] text-muted">Carregando mensagens anteriores…</div>}
        {!messages.hasNextPage && !messages.isLoading && mensagens.length >= PAGINA_MENSAGENS && (
          <div className="py-2 text-center text-[11px] text-faint">Começo da conversa</div>
        )}
        {messages.isLoading && (
          <div className="space-y-2 pt-2">
            {[60, 40, 75, 35].map((w, i) => (
              <div key={i} className={i % 2 ? 'flex justify-end' : 'flex'}><div className="animate-pulse rounded-lg bg-panel/70 h-9" style={{ width: `${w}%` }} /></div>
            ))}
          </div>
        )}
        {mensagens.map((m, i) => <Fragment key={m.id}>{encerradosAntes(mensagens[i - 1], m).map((e) => <MarcoDeAtendimento key={e.id} e={e} seguinte {...marcoFeedback(e)} />)}{mudouODia(mensagens[i - 1], m) && <SeparadorDeDia data={m.createdAt} />}{trocasDeNumero.has(m.id) && <SeparadorDeNumero label={nomeDoNumero.get(trocasDeNumero.get(m.id)!) ?? 'outro número'} recebida={m.direction === 'in'} />}<Bubble m={m} canResend={!numberOffline} onVerMidia={setVendoMidia} onResponder={setRespondendo} onEncaminhar={setEncaminhando} onApagar={podeApagar(m) ? setApagando : undefined} onEditar={podeEditar(m) ? setEditando : undefined} onNaoLida={naoLidaDaqui} onTicket={podeAbrirTicket ? abrirTicket : undefined} ticketsDaqui={ticketsPorMensagem.get(m.id)} podeVerApagada={podeVerApagada} citada={m.quotedId ? mensagens.find((x) => x.externalId === m.quotedId) : undefined} contato={nomeContato} /></Fragment>)}
        {ultima && encerramentos.filter((e) => e.createdAt > ultima.createdAt).map((e) => <MarcoDeAtendimento key={e.id} e={e} {...marcoFeedback(e)} />)}
        {typing && <TypingBubble recording={typing.state === 'recording'} />}
        <div ref={bottomRef} />
      </div>

      {closing && <CloseModal conversationId={conv.id} onClose={() => setClosing(false)} onClosed={() => { if (!embedded) ui.setConversation(null); }} />}
      {historico && <HistorySheet conversationId={conv.id} onClose={() => setHistorico(false)} />}
      <ConfirmDialog
        open={!!trocandoPara}
        title={`Enviar por ${trocandoPara?.label ?? ''}?`}
        confirmLabel="Trocar número"
        text={`As próximas mensagens desta conversa saem pelo número ${trocandoPara?.label ?? ''}${trocandoPara?.phone ? ` (${formatPhone(trocandoPara.phone)})` : ''}. O histórico continua aqui, e cada trecho mostra por qual número passou. No celular do cliente é outro número. ${trocandoPara?.provider === 'meta' ? 'Na API oficial, se ele não falou por esse número nas últimas 24h, a primeira mensagem precisa ser um template aprovado.' : 'No QR Code, se ele nunca falou com esse número, a primeira mensagem conta como contato novo do dia (limite de proteção do chip).'} Se ele responder pelo número antigo, a conversa volta a responder por lá.`}
        onConfirm={() => trocandoPara ? trocarCanal.mutateAsync({ id: conv.id, numberId: trocandoPara.id })
          .then((c) => {
            const aberta = !!c.lastInboundAt && Date.now() - Date.parse(c.lastInboundAt) < 24 * 60 * 60 * 1000;
            if (aberta) toast.ok(`Agora a conversa envia por ${c.number.label}`);
            else toast.warn(`Agora a conversa envia por ${c.number.label}. Comece com um template: o cliente não falou por esse número nas últimas 24h.`);
          })
          .catch((err) => { toast.err(err); throw err; }) : undefined}
        onClose={() => setTrocandoPara(null)}
      />
      {editando && <EditMessageModal m={editando} onClose={() => setEditando(null)} />}
      <ConfirmDialog
        open={!!apagando}
        title="Apagar mensagem?"
        danger
        confirmLabel="Apagar"
        text={apagando?.internal
          ? 'A nota sai do histórico e fica no lugar o registro de quem apagou e quando.'
          : apagando?.direction === 'in'
            ? 'A mensagem do contato some do painel (no celular dele ela continua). Fica no lugar o registro de quem apagou e quando.'
            : 'Se foi enviada há menos de 2 dias, o WhatsApp também tenta apagar no celular do contato (a API oficial da Meta não permite). No painel fica o registro de quem apagou e quando.'}
        onConfirm={() => apagando ? apagar.mutateAsync({ conversationId: apagando.conversationId, messageId: apagando.id })
          .then((r) => (r.notice ? toast.warn(r.notice) : toast.ok(r.forEveryone ? 'Mensagem apagada para todos' : 'Mensagem apagada')))
          .catch((err) => { toast.err(err); throw err; }) : undefined}
        onClose={() => setApagando(null)}
      />
      <ConfirmDialog
        open={limpando}
        title="Limpar o histórico desta conversa?"
        danger
        confirmLabel="Limpar histórico"
        text="Todas as mensagens somem do painel (no celular do contato continuam) e o que ainda estava na fila de envio é cancelado. Fica registrado quem limpou e quando. A conversa continua existindo."
        onConfirm={() => limpar.mutateAsync(conv.id)
          .then((r) => toast.ok(`${r.cleared} ${r.cleared === 1 ? 'mensagem apagada' : 'mensagens apagadas'}`))
          .catch((err) => { toast.err(err); throw err; })}
        onClose={() => setLimpando(false)}
      />
      <ConfirmDialog
        open={excluindo}
        title="Excluir esta conversa?"
        danger
        typeToConfirm="EXCLUIR"
        confirmLabel="Excluir conversa"
        text={'A conversa some do painel com todas as mensagens, o histórico do atendimento, as tags e as mensagens agendadas — e sai dos relatórios. No celular do contato nada muda, e o contato continua cadastrado: se ele escrever de novo, abre uma conversa nova.\n\nFica registrado na auditoria quem excluiu. Não dá para desfazer. Conversa com venda ou orçamento pago não pode ser excluída (use "Limpar histórico").'}
        onConfirm={() => excluir.mutateAsync(conv.id)
          .then(() => toast.ok('Conversa excluída'))
          .catch((err) => { toast.err(err); throw err; })}
        onClose={() => setExcluindo(false)}
      />

      {encaminhando && <ForwardModal message={encaminhando} onClose={() => setEncaminhando(null)} />}
      {enviandoTemplate && <TemplateSendModal conversationId={conv.id} numberId={conv.number.id} onClose={() => setEnviandoTemplate(false)} />}
      {vendoMidia && indiceMidia >= 0 && (
        <MediaViewerModal
          midias={midias}
          indice={indiceMidia}
          onIndice={(i) => setVendoMidia(midias[i]?.url ?? null)}
          onClose={() => setVendoMidia(null)}
        />
      )}

      {/* prévia do que vai ser enviado, sobre o chat — nada sobe antes de confirmar */}
      {/* o link entra no campo da MENSAGEM (sai da nota, se estava nela) — o atendente revisa e envia */}
      {ticketDe && ticketOpts.data && (
        <NewTicketModal opts={ticketOpts.data} origem={ticketDe} onClose={() => setTicketDe(null)} onCriado={() => setTicketDe(null)} />
      )}
      <BudgetModal open={orcando} onClose={() => setOrcando(false)} conversationId={conv.id} onInserir={(t) => { setModoNota(false); inserirNoTexto(t); }} onEnviar={enviarTexto} />
      {previa && (
        <MediaPreview
          file={previa}
          enviando={uploading || send.isPending || criarProtegida.isPending}
          onCancel={() => setPrevia(null)}
          onConfirm={enviarDaPrevia}
        />
      )}
      <AppointmentModal open={scheduling} onClose={() => setScheduling(false)} contact={conv.contact} conversationId={conv.id} />

      {/* agendadas desta conversa: aparece mesmo com o campo bloqueado (encerrada, de outra pessoa) */}
      <ScheduledMessagesBar conversationId={conv.id} />

      {feedbackDe?.actor && (
        <AttendanceFeedbackModal conversationId={conv.id} closeEventId={feedbackDe.id} closedAt={feedbackDe.createdAt}
          startedAt={[...encerramentos].reverse().find((x) => x.createdAt < feedbackDe.createdAt)?.createdAt ?? null}
          agent={feedbackDe.actor} contato={nomeContato} onClose={() => setFeedbackDe(null)} />
      )}
      {/* editor da imagem da nota: abre ao colar/escolher e no "Marcar" da miniatura */}
      {marcando && (
        <ImageMarkup file={marcando.blob}
          onCancel={() => setMarcando(null)}
          onDone={(b) => { const m = marcando; setMarcando(null); void subirImagemNota(b, m.nome); }} />
      )}
      {/* Composer */}
      {noteMode ? (
        <form onSubmit={submit} className="border-t-2 border-dashed border-warn/60 bg-warn-soft px-3 py-2 space-y-1.5"
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
          onDrop={(e) => { const f = e.dataTransfer.files?.[0]; if (f) { e.preventDefault(); void anexarNaNota(f); } }}>
          <AbasDoEnvio nota onNota={setModoNota} podeNota onOrcamento={!travado ? () => setOrcando(true) : undefined} />
          {(imagemNota || subindoImagem) && (
            <div className="flex items-center gap-2 rounded-lg bg-panel/70 border border-warn/30 p-1.5 w-fit max-w-full">
              {imagemNota ? <img src={imagemNota.url} alt="" className="h-14 w-14 rounded object-cover shrink-0" /> : <div className="h-14 w-14 rounded bg-warn/10 grid place-items-center shrink-0"><Loader2 size={16} className="animate-spin text-warn-ink" /></div>}
              <div className="min-w-0 text-[11.5px] text-warn-ink">
                <div className="font-semibold truncate max-w-[220px]">{imagemNota?.fileName ?? 'Enviando imagem…'}</div>
                <div className="opacity-80">Vai junto com a nota — só a equipe vê</div>
              </div>
              {imagemNota && arquivoNota && (
                <button type="button" onClick={() => setMarcando({ ...arquivoNota, nova: false })} title="Riscar, destacar ou apontar na imagem"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-warn-ink hover:bg-warn/15"><Pencil size={12} />Marcar</button>
              )}
              {imagemNota && <button type="button" onClick={() => { setImagemNota(null); setArquivoNota(null); }} title="Tirar a imagem" aria-label="Tirar a imagem" className="p-1 rounded text-warn-ink/70 hover:text-danger"><X size={14} /></button>}
            </div>
          )}
          <div className="relative flex items-end gap-2">
            {mencao.popover}
            <input ref={imagemNotaInput} type="file" accept="image/*" className="hidden" onChange={(e) => { void anexarNaNota(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" onClick={() => imagemNotaInput.current?.click()} disabled={subindoImagem}
              title="Anexar imagem à nota (ou cole um print com Ctrl+V)" aria-label="Anexar imagem à nota"
              className="h-9 shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold text-warn-ink border border-warn/40 bg-panel/60 hover:bg-warn/15 disabled:opacity-50">
              <ImageIcon size={16} /><span className="hidden sm:inline">Imagem</span>
            </button>
            <textarea
              ref={notaRef}
              value={textoNota}
              onChange={(e) => { setTextoNota(e.target.value); mencao.sync(e.target); }}
              onSelect={(e) => mencao.sync(e.currentTarget)}
              // print colado (Ctrl+V): vira a imagem da nota em vez de texto
              onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); void anexarNaNota(f); } }}
              onKeyDown={(e) => {
                if (mencao.onKeyDown(e)) return;
                if (e.key === 'Escape') return setModoNota(false);
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); }
              }}
              rows={1}
              placeholder={ownedByOther ? `Nota para ${conv.assignee?.name} — o contato não vê (cole um print com Ctrl+V)` : 'Nota para a equipe — cite @Nome e cole um print com Ctrl+V (o contato não vê)'}
              className="flex-1 resize-none min-h-[38px] max-h-40 overflow-y-hidden scrollbar-thin rounded-xl bg-panel border border-warn/40 text-ink placeholder:text-warn-ink/60 px-3.5 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-warn/50"
            />
            <Button type="submit" className="h-9 rounded-full px-3.5 bg-warn hover:bg-warn/90 text-white border-0" disabled={(!textoNota.trim() && !imagemNota) || subindoImagem} loading={sendNote.isPending} icon={<StickyNote size={15} />}>Adicionar nota</Button>
          </div>
        </form>
      ) : travado && podeNota ? (
        <div className="bg-field border-t border-line px-3 py-2 flex items-center gap-2">
          <Button type="button" variant="ghost" className="w-9 h-9 rounded-full p-0 border-0 bg-transparent text-muted hover:text-warn-ink" onClick={() => setModoNota(true)} title="Abrir cadeado para enviar nota interna (Alt+N)" icon={<Lock size={18} />} />
          <div className="flex-1 text-sm text-muted py-2.5"><b className="text-ink">{conv.assignee?.name}</b> está atendendo. Abra o cadeado (Alt+N) para mandar uma nota interna, ou transfira para você.</div>
        </div>
      ) : travado ? (
        <div className="bg-field border-t border-line px-4 py-3 text-sm text-muted flex items-center gap-2">
          <UserRound size={16} className="shrink-0" />
          <span className="flex-1"><b className="text-ink">{conv.assignee?.name}</b> está atendendo esta conversa. Peça a transferência ou aguarde a devolução à fila.</span>
        </div>
      ) : numberOffline ? (
        <div className="bg-danger-soft border-t border-danger/30 px-4 py-3 text-sm text-danger-ink flex items-center gap-2">
          <WifiOff size={16} className="shrink-0" />
          <span className="flex-1">O número <b>{conv.number.label}</b> está desconectado. Você continua recebendo, mas não consegue responder.</span>
          <Link href="/numeros" className="underline font-medium whitespace-nowrap">Conectar</Link>
          {botaoNota}
        </div>
      ) : quotaHit ? (
        <div className="bg-warn-soft border-t border-warn/30 px-4 py-3 text-sm text-warn-ink flex items-center gap-2">
          <span className="flex-1">{usage.data?.quota?.reason ?? 'Envio bloqueado pelo plano.'} Veja em <Link href="/plano" className="underline font-medium">Plano e uso</Link>.</span>
          {botaoNota}
        </div>
      ) : conv.status === 'closed' ? (
        <div className="bg-panel border-t border-line px-4 py-3 text-sm text-muted flex flex-wrap items-center justify-center gap-3">
          <span>Atendimento encerrado{conv.assignee ? <> (atendido por <b className="text-ink">{conv.assignee.name}</b>)</> : null}. Para falar de novo, comece um novo atendimento — ele fica com você.</span>
          <Button size="sm" icon={<RotateCcw size={14} />} loading={setStatus.isPending} onClick={() => setStatus.mutateAsync({ id: conv.id, status: 'in_progress' }).then(() => { toast.ok('Novo atendimento aberto com você'); setFilterStatus('in_progress', true); }).catch(toast.err)}>
            Novo atendimento
          </Button>
          {botaoNota}
        </div>
      ) : janelaFechada ? (
        <div className="bg-warn-soft border-t border-warn/30 px-4 py-3 text-sm text-warn-ink flex items-center gap-2">
          <Clock size={16} className="shrink-0" />
          <span className="flex-1">Janela de 24h fechada: o contato não escreve há mais de um dia. Na API oficial só sai <b>template aprovado</b>.</span>
          <Button type="button" size="sm" onClick={() => setEnviandoTemplate(true)} icon={<FileCheck2 size={14} />}>Enviar template</Button>
          {botaoNota}
        </div>
      ) : (
        <form onSubmit={submit} className="bg-panel border-t border-line px-2.5 py-1.5 space-y-1.5">
          <AbasDoEnvio nota={false} onNota={setModoNota} podeNota={podeNota} onOrcamento={() => setOrcando(true)} />
          {ownedByOther && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warn-soft border border-warn/30 px-3 py-1.5 text-xs text-warn-ink">
              <UserRound size={14} className="shrink-0" />
              <span className="flex-1 min-w-0"><b>{conv.assignee?.name}</b> está atendendo. Se você responder, o atendimento passa para você.</span>
              <button type="button" disabled={claim.isPending} onClick={() => claim.mutateAsync(conv.id).then(() => toast.ok('Você assumiu este atendimento')).catch(toast.err)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold bg-panel/70 hover:bg-panel whitespace-nowrap disabled:opacity-60"><Hand size={13} /> Assumir agora</button>
            </div>
          )}
          <OrcamentosAguardando conversationId={conv.id} ultimaDoContato={ultimaDoContato} onEnviar={enviarTexto} />
          {contatoFrio && <ColdContactNotice numberId={conv.number.id} />}
          {attachment && (
            <div className="flex items-center gap-3 rounded-xl bg-field px-3 py-2 text-sm">
              {attachment.mimeType.startsWith('image/') ? <img src={attachment.url} alt="" className="w-12 h-12 rounded object-cover" /> : <FileText size={20} className="text-muted" />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{attachment.fileName}</div>
                <div className="text-xs text-faint">{(attachment.size / 1024).toFixed(0)} KB · {protegida ? 'a legenda aparece só na página do link' : 'legenda opcional abaixo'}</div>
                {podeProteger && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink cursor-pointer" title="A foto não vai pelo WhatsApp: o contato recebe um link que expira. Use para foto de remédio, receita ou documento.">
                      <input type="checkbox" checked={protegida} onChange={(e) => setProtegida(e.target.checked)} className="accent-accent" />
                      <Lock size={12} className={protegida ? 'text-accent' : 'text-faint'} /> Enviar como link protegido
                    </label>
                    {protegida && (
                      <label className="inline-flex items-center gap-1 text-xs text-muted">
                        válido por
                        <select value={validade} onChange={(e) => setValidade(Number(e.target.value))} className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-xs text-ink">
                          {[...SECURE_MEDIA_VALIDITY_HOURS].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{secureMediaValidityLabel(h)}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setAttachment(null)} className="text-faint hover:text-ink"><X size={16} /></button>
            </div>
          )}
          {respondendo && (
            <div className="flex items-stretch gap-2 rounded-lg bg-field border-l-4 border-accent px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-accent-ink">{respondendo.direction === 'out' ? 'Respondendo a você' : `Respondendo a ${nomeContato}`}</div>
                <div className="text-[12px] text-muted truncate">{resumoDaMensagem(respondendo)}</div>
              </div>
              <button type="button" onClick={() => setRespondendo(null)} className="text-faint hover:text-ink self-center" title="Cancelar resposta"><X size={15} /></button>
            </div>
          )}
          <div className="relative flex items-end gap-2">
          {barra !== null && (
            <QuickReplyPopover
              conversationId={conv.id}
              onEscolhido={() => { setBarra(null); requestAnimationFrame(() => campoRef.current?.focus()); }}
              onCancelar={() => {
                // Esc: a pessoa queria a barra mesmo — devolve no lugar onde foi digitada
                const pos = barra;
                setBarra(null);
                setText((t) => t.slice(0, pos) + '/' + t.slice(pos));
                requestAnimationFrame(() => { const el = campoRef.current; if (el) { el.focus(); el.setSelectionRange(pos + 1, pos + 1); } });
              }}
            />
          )}
          <input ref={fileRef} type="file" hidden onChange={pickFile} accept={accept} />
          {!gravando && (
            <>
              <textarea
                ref={campoRef}
                value={text}
                onChange={(e) => {
                  const tipo = (e.nativeEvent as InputEvent).inputType ?? '';
                  // `/` no começo ou depois de espaço abre as respostas rápidas (URL e "1/2" não)
                  const pos = e.target.selectionStart - 1;
                  if (temRapidas && tipo === 'insertText' && (e.nativeEvent as InputEvent).data === '/' && (pos === 0 || /\s/.test(e.target.value[pos - 1]))) {
                    setBarra(pos);
                    return;
                  }
                  if (tipo.startsWith('insert') && tipo !== 'insertFromPaste' && tipo !== 'insertFromDrop') digitados.current += Math.max(0, e.target.value.length - text.length);
                  if (!e.target.value) digitados.current = 0;
                  setText(e.target.value);
                  presenca.digitou(e.target.value);
                }}
                onBlur={presenca.parar}
                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), submit())}
                onPaste={colar}
                rows={1}
                placeholder={attachment ? 'Legenda (opcional)' : 'Mensagem… (Enter envia)'}
                className="flex-1 resize-none min-h-[38px] max-h-40 overflow-y-hidden scrollbar-thin rounded-xl bg-field text-ink placeholder:text-faint px-3.5 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/40"
              />
            </>
          )}
          {/* microfone no lugar do enviar: com algo escrito (ou anexo) vira o botão de enviar */}
          {text.trim() || attachment ? (
            <Button type="submit" className="w-9 h-9 rounded-full p-0" disabled={uploading} loading={send.isPending} icon={<Send size={18} />} title="Enviar" />
          ) : (
            <AudioRecorder disabled={uploading} onRecorded={sendRecorded} onRecordingChange={setGravando} />
          )}
          </div>

          {/* atalhos embaixo do campo, como no WhatsApp: a mão está no teclado */}
          {!gravando && (
            <ComposerBar
              conversationId={conv.id}
              onInserir={inserirNoTexto}
              onEscolherArquivo={pick}
              enviando={uploading}
              assinando={assinando}
              assinaturaObrigatoria={assinaturaObrigatoria}
              onAssinando={setAssinando}
              direita={ai.enabled ? <CopilotBar conversationId={conv.id} text={text} onText={setText} /> : null}
              texto={text}
              onAgendado={() => setText('')}
              onFigurinha={noteMode ? undefined : enviarFigurinha}
            />
          )}
        </form>
      )}
    </>
  );
}
