import type { InboundEdit, InboundMessage, InboundPresence, InboundReaction, MessageTemplate, OutboundMessage, SendResult, StatusUpdate, NumberStatus } from '@atendo/shared';

/** Como o número está configurado no provider (descriptografado do banco). */
export interface NumberContext {
  numberId: string;
  tenantId: string;
  phone: string;
  externalId: string;
  config: Record<string, unknown>;
}

export interface MediaPayload {
  data: Buffer;
  mimeType: string;
  fileName?: string;
}

/** Reação (emoji) que o atendente manda a uma mensagem da conversa. `emoji` vazio = retirar. */
export interface OutboundReaction {
  /** telefone do contato em E.164 */
  to: string;
  /** id no provider da mensagem reagida */
  targetExternalId: string;
  /** a reagida saiu de nós — a Evolution precisa disso para achar a mensagem */
  targetFromMe: boolean;
  emoji: string;
}

/** Mensagem nossa a apagar no celular do contato ("apagar para todos"). */
export interface OutboundRevoke {
  /** telefone do contato em E.164 */
  to: string;
  /** id no provider da mensagem enviada */
  externalId: string;
}

/** Novo texto para uma mensagem que NÓS enviamos. */
export interface OutboundEdit {
  /** telefone do contato em E.164 */
  to: string;
  /** id no provider da mensagem enviada */
  externalId: string;
  text: string;
}

export interface InboundContactName {
  externalNumberId: string;
  /** telefone do contato, só dígitos */
  phone: string;
  name: string;
}

/** Etapas de uma ligação de WhatsApp (evento `call` da Evolution/Baileys). */
export type CallStatus = 'offer' | 'ringing' | 'accept' | 'reject' | 'timeout' | 'terminate';

/** Ligação recebida no número (docs/ligacoes.md). Não é mensagem: só avisa o painel. */
export interface InboundCall {
  externalNumberId: string;
  callId: string;
  /** telefone do contato; ausente quando o WhatsApp só manda o @lid (sem telefone) */
  from?: string;
  /** jid como veio, para o log e para o aviso quando não há telefone */
  jid: string;
  isVideo: boolean;
  status: CallStatus;
  at: Date;
}

/** Participante citado num evento de grupo. Sem `phone` quando o WhatsApp só mandou o @lid. */
export interface GroupEventPerson {
  jid: string;
  phone?: string;
  /** nome que a Evolution conhece (agenda do aparelho); muitas vezes vazio */
  name?: string;
}

/**
 * Alguém entrou, saiu, foi adicionado/removido ou virou admin num grupo (`group-participants.update`,
 * só Evolution). Vira uma linha `type: 'system'` na conversa do grupo — só nos grupos liberados para
 * as conversas (docs/grupos.md).
 */
export interface InboundGroupEvent {
  externalNumberId: string;
  /** jid do grupo (`…@g.us`), que é o `phone` do contato do grupo */
  groupJid: string;
  /** como veio do WhatsApp: add | remove | promote | demote (outros são ignorados no parse) */
  action: 'add' | 'remove' | 'promote' | 'demote';
  /** quem fez; ausente quando o WhatsApp não informa (ex.: entrou pelo link) */
  author?: GroupEventPerson;
  participants: GroupEventPerson[];
  at: Date;
}

export interface ParsedWebhook {
  /** ligações (só Evolution). `offer` = está chamando agora */
  calls?: InboundCall[];
  /** entrou/saiu/adicionou/admin em grupo liberado (só Evolution) */
  groupEvents?: InboundGroupEvent[];
  messages: InboundMessage[];
  statuses: StatusUpdate[];
  /** reações a mensagens — não são mensagens, só marcam a reagida */
  reactions: InboundReaction[];
  /** mensagem editada: troca o texto da original, não cria outra. Só a Evolution informa. */
  edits?: InboundEdit[];
  /** "digitando…"/"gravando áudio…" do contato — efêmero, só repassado ao painel. Meta não manda. */
  presences?: InboundPresence[];
  /**
   * Nome de contato vindo da sincronização de contatos (Evolution). Pode ser o da AGENDA do
   * celular ou só o pushName repetido — quem decide é `InboundService.applyContactName`.
   */
  contactNames?: InboundContactName[];
  /**
   * Histórico antigo do celular (coexistência da Meta, `history`): entra como importado — sem
   * fluxo, sem cobrança, sem mexer em não-lidas (docs/meta-cadastro-incorporado.md#coexistência).
   */
  history?: InboundMessage[];
  /** mudanças de conexão (QR lido, desconectou) */
  connection?: {
    externalNumberId: string;
    status: NumberStatus;
    qrCode?: string;
    /** telefone real que conectou (E.164 sem +), quando o provider informa */
    phone?: string;
    /** true = estado intermediário (ex.: 'connecting' logo após parear) — não deve derrubar um número conectado */
    transient?: boolean;
    /** true = fechamento definitivo (401/402/403/406): sessão encerrada ou conta restrita; precisa de QR novo */
    loggedOut?: boolean;
    /** estado cru do provider (Evolution: open | connecting | close | refused) */
    state?: string;
    /** código do fechamento (Evolution `statusReason`; 200 no open) */
    statusReason?: number;
    /** instante do evento no relógio do provider (Evolution `date_time` — hora local com "Z", não UTC) */
    at?: string;
    /** carimbo de ordem da guarda de conexão da Evolution (atendoBoot/atendoSeq/atendoGen; docs/29) */
    order?: { boot: number; seq: number; gen?: number };
  };
}

export interface HistoryQuery {
  /** telefone do contato, só dígitos */
  phone: string;
  /** só mensagens anteriores a este instante (a mais antiga que já temos) */
  before: Date;
  limit: number;
  /**
   * Ids no provider de mensagens desta conversa que já temos. O provider pode ter o chat
   * gravado com outro identificador além do telefone (Evolution: `@lid`) e descobre qual por eles.
   */
  knownExternalIds: string[];
  /** identificadores do chat já descobertos numa rodada anterior (`HistoryPage.chatIds`): pula a descoberta */
  chatIds?: string[];
}

export interface HistoryPage {
  /** só o que é mensagem de conversa (sem reação, edição, grupo), com `fromMe` preenchido */
  messages: InboundMessage[];
  /** o provider não tem nada mais antigo */
  exhausted: boolean;
  /** horário do registro mais antigo lido, mesmo que descartado — de onde a próxima busca continua */
  oldest?: Date;
  /** identificadores do chat usados nesta busca, para a próxima rodada não descobrir de novo */
  chatIds?: string[];
}

/** Tudo o que o provider guardou do número numa janela, de todos os chats (recuperação de buraco). */
export interface RecentQuery {
  since: Date;
  until: Date;
}

export interface RecentPage {
  /** só mensagens de conversa (sem reação, edição, grupo, status), com `fromMe` preenchido */
  messages: InboundMessage[];
  /** descartadas por não dar para saber o telefone (Evolution: chat só como `@lid`) */
  unresolved: number;
  /** a janela tinha mais do que o teto de leitura: o resto fica para a próxima rodada */
  truncated: boolean;
}

/**
 * Contrato único. UI, banco e filas só conhecem esta interface.
 * Trocar Meta <-> Evolution = trocar o campo `provider` do número.
 */
export interface WhatsAppProvider {
  readonly kind: 'meta' | 'evolution';

  /** Cria/registra o número no provider e devolve o que for necessário (QR, status). */
  connect(ctx: NumberContext): Promise<{ status: NumberStatus; qrCode?: string }>;
  disconnect(ctx: NumberContext): Promise<void>;
  /** Remove definitivamente o número do provider (ex.: apaga a instância na Evolution). Opcional. */
  destroy?(ctx: NumberContext): Promise<void>;
  /** Reinicia a sessão sem novo pareamento (Evolution: socket zumbi). Opcional. */
  restart?(ctx: NumberContext): Promise<void>;
  getStatus(ctx: NumberContext): Promise<NumberStatus>;
  /**
   * A sessão responde? Consulta leve ao WhatsApp pela própria sessão; lança se não responder no
   * prazo. Só Evolution (session-probe.ts) — a Meta não tem sessão.
   */
  probe?(ctx: NumberContext): Promise<void>;

  /**
   * `media.data` (Buffer) é preenchido pelo OutboundProcessor a partir do storage —
   * o provider nunca precisa de URL pública.
   */
  send(ctx: NumberContext, message: OutboundMessage, media?: MediaPayload): Promise<SendResult>;
  /** Baixa a mídia de uma mensagem recebida (id/raw vêm do InboundMessage). */
  fetchMedia(ctx: NumberContext, message: InboundMessage): Promise<MediaPayload | null>;
  /**
   * Foto/vídeo do status que o contato respondeu (`quotedFromStatus`). Opcional: só a Evolution
   * entrega resposta a status com a mídia citada.
   */
  fetchQuotedMedia?(ctx: NumberContext, message: InboundMessage): Promise<MediaPayload | null>;
  /**
   * Foto de perfil do contato. Opcional: a API oficial da Meta não expõe isto, então só a
   * Evolution implementa. Devolve `null` quando o contato não tem foto ou a esconde.
   */
  fetchProfilePicture?(ctx: NumberContext, phone: string): Promise<MediaPayload | null>;
  /** Telefone de um `@lid` (ligação chega só com ele): da última mensagem guardada desse contato. Só Evolution. */
  phoneFromLid?(ctx: NumberContext, lid: string): Promise<string | undefined>;
  /**
   * JIDs da chave de uma mensagem como o provider guardou (com o `@lid` que o webhook da
   * Evolution troca pelo telefone). Usado para decifrar edição no formato novo.
   */
  storedKeyJids?(ctx: NumberContext, externalId: string): Promise<string[]>;
  /**
   * Histórico da conversa guardado no provider, anterior a `before`, da mais nova para a mais
   * antiga (docs/historico-de-mensagens.md). Opcional: só a Evolution guarda o que passou pelo
   * aparelho; a Meta só entrega o que chega pelo webhook.
   */
  fetchHistory?(ctx: NumberContext, query: HistoryQuery): Promise<HistoryPage>;
  /** mensagens de todos os chats numa janela de horário (docs/historico-de-mensagens.md#recuperação) */
  fetchRecent?(ctx: NumberContext, query: RecentQuery): Promise<RecentPage>;
  /**
   * `phone`: telefone do contato, para o provider que precisa do chat além do id. Lista = várias
   * recebidas do MESMO chat (abrir a conversa com não lidas); a Meta só precisa da mais recente.
   */
  markRead(ctx: NumberContext, externalMessageId: string | string[], phone?: string): Promise<void>;
  /**
   * O telefone tem conta no WhatsApp? `null` = não deu para saber (não bloqueia). Opcional: a
   * Meta não oferece a consulta.
   */
  hasWhatsApp?(ctx: NumberContext, phone: string): Promise<boolean | null>;
  /** Reage a uma mensagem. Não é mensagem: não gera id, não entra no histórico. Lança se o provider recusar. */
  react(ctx: NumberContext, reaction: OutboundReaction): Promise<void>;
  /**
   * "Apagar para todos" de uma mensagem que NÓS enviamos. Opcional: a Cloud API da Meta não
   * tem essa operação — sem o método, a mensagem é apagada só no painel. Lança se o provider
   * recusar (prazo do WhatsApp, mensagem inexistente).
   */
  revoke?(ctx: NumberContext, target: OutboundRevoke): Promise<void>;
  /**
   * Editar o texto de uma mensagem que NÓS enviamos. Opcional: a Cloud API da Meta não tem essa
   * operação. Lança se o provider recusar (prazo de 15 min do WhatsApp, mensagem inexistente).
   */
  editMessage?(ctx: NumberContext, target: OutboundEdit): Promise<void>;
  /**
   * Pede ao WhatsApp para avisar quando o contato digitar/gravar (`presence.update`). Sem
   * isto o "digitando…" nunca chega. Opcional: a Meta não tem esse recurso.
   */
  subscribePresence?(ctx: NumberContext, phone: string): Promise<void>;
  /**
   * Presença para o contato (atendente escrevendo no painel). `composing` dura `ms` e volta a
   * `paused` sozinho; `paused` encerra na hora. Só no QR.
   */
  sendTyping?(ctx: NumberContext, phone: string, ms: number, state?: 'composing' | 'paused'): Promise<void>;
  /** online/offline da conta inteira. O WhatsApp não mostra "digitando" de quem está offline. */
  setOnline?(ctx: NumberContext, online: boolean): Promise<void>;
  /**
   * Nome que o provider guardou para o contato (agenda ou pushName, sem distinção). Usado só
   * para dar nome a contato que nasceu sem nenhum. Opcional: a Meta não tem agenda.
   */
  contactName?(ctx: NumberContext, phone: string): Promise<string | undefined>;
  /**
   * Templates aprovados da conta (HSM). Opcional: só a Meta tem — na Evolution qualquer texto
   * pode iniciar conversa.
   */
  listTemplates?(ctx: NumberContext): Promise<MessageTemplate[]>;
  /**
   * Agenda de contatos do aparelho (telefone só dígitos + nome). Opcional: só a Evolution tem —
   * a Meta não expõe a agenda do celular. Usado pela sincronização periódica de contatos.
   */
  listContacts?(ctx: NumberContext): Promise<{ phone: string; name: string }[]>;
  /**
   * Grupos de que o número participa (`jid` com `@g.us`). Opcional: só a Evolution — a API
   * oficial não fala com grupos. Usado só pela tela de grupos autorizados (docs/grupos.md).
   */
  listGroups?(ctx: NumberContext): Promise<{ jid: string; name: string; size: number }[]>;
  /** Participantes de um grupo, para mencionar com @ pelo painel. Opcional: só a Evolution. */
  groupParticipants?(ctx: NumberContext, groupJid: string): Promise<GroupParticipant[]>;

  /** Valida assinatura/autenticidade do webhook. Lança se inválido. */
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): void;
  parseWebhook(body: unknown): ParsedWebhook;
}

/** Participante cru do grupo: `jid` como o WhatsApp manda (@lid ou telefone), `phone` só dígitos. */
export interface GroupParticipant { jid: string; phone: string | null; name: string | null; admin: boolean }
