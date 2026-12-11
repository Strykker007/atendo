/**
 * Agente de IA com etapas (docs/agente-ia.md): um roteiro de atendimento em blocos. Cada etapa
 * tem o seu prompt (o que a IA busca nela), para onde avança e quando, e quais ferramentas do
 * sistema a IA pode usar ali. A IA PEDE as ações; quem confere e executa é o código.
 */
import type { ContactField, ContentMediaKind } from './flows.js';

/** Ferramentas do sistema que a IA pode pedir. Cada uma só vale com os alvos liberados no agente. */
export const AGENT_TOOLS = {
  transfer_department: { label: 'Transferir para departamento', desc: 'Passa a conversa para um departamento e entrega para a equipe.' },
  handoff: { label: 'Chamar um atendente', desc: 'Entrega a conversa para a fila humana quando a IA não deve seguir.' },
  add_tag: { label: 'Etiquetar', desc: 'Marca o atendimento (tag de transição) ou o contato (tag permanente) com uma das etiquetas liberadas.' },
  set_contact_field: { label: 'Salvar dado do contato', desc: 'Grava nome, e-mail, endereço ou um campo personalizado da ficha que o contato informou.' },
  close: { label: 'Encerrar a conversa', desc: 'Encerra com um dos motivos liberados quando o assunto terminou.' },
} as const;
export type AgentToolKey = keyof typeof AGENT_TOOLS;
export const AGENT_TOOL_KEYS = Object.keys(AGENT_TOOLS) as AgentToolKey[];

export interface AgentTransition {
  /** etapa de destino */
  to: string;
  /** condição em linguagem natural: "o cliente disse qual produto quer" */
  when: string;
}

export interface AgentStage {
  id: string;
  name: string;
  /** o prompt da etapa: o que a IA faz e busca aqui */
  goal: string;
  transitions: AgentTransition[];
  /** ferramentas que a IA pode usar NESTA etapa (subconjunto das liberadas no agente) */
  tools: AgentToolKey[];
}

/** Alvos liberados de cada ferramenta: a IA só escolhe entre estes. */
export interface AgentToolTargets {
  departmentIds?: string[];
  tagIds?: string[];
  closeReasonIds?: string[];
  /** campos da ficha, como no bloco Salvar dos fluxos: `name`, `email`, `address`, `note1`, `note2` ou `attribute:<rótulo>` */
  contactFields?: string[];
}

export type AgentTone = 'friendly' | 'formal' | 'casual';
export const AGENT_TONES: Record<AgentTone, string> = { friendly: 'Simpático e acolhedor', formal: 'Formal e objetivo', casual: 'Descontraído' };

export interface AiAgentConfig {
  name: string;
  /** quem a IA é: "Você é a Ana, atendente da Farmácia Modelo" */
  persona: string;
  tone: AgentTone;
  /** regras gerais que valem em todas as etapas ("nunca prometa prazo de entrega") */
  rules: string;
  /** base de conhecimento: única fonte de fatos (preços, horários, endereço, políticas) */
  knowledge: string;
  stages: AgentStage[];
  targets: AgentToolTargets;
  /** respostas no máximo por conversa antes de entregar para humano (freio de custo) */
  maxReplies: number;
  isActive: boolean;
  /** como lê os documentos: trechos buscados (padrão) ou o texto inteiro a cada resposta */
  docsMode?: AgentDocsMode;
  /** o vendedor da empresa: botão "Deixar a IA vender" + técnicas de venda (docs/ia-vendedora.md) */
  isSeller?: boolean;
  /** fotos, vídeos e documentos que a IA envia na hora certa (docs/agente-ia.md#arquivos) */
  files?: AgentFile[];
}

/**
 * Arquivo do agente (docs/agente-ia.md#arquivos): a descrição diz à IA o que é e quando enviar
 * ("vídeo da cachoeira da pousada Serra Azul; enviar quando perguntarem da cachoeira").
 */
export interface AgentFile {
  id: string;
  kind: ContentMediaKind;
  /** chave no storage (`media/<tenant>/…`) */
  mediaKey: string;
  mediaName?: string;
  mimeType?: string;
  size?: number;
  /** o que é e quando enviar: é o que a IA lê para decidir */
  description: string;
  /** legenda que vai junto (foto, vídeo, documento) */
  caption?: string;
}
export const AGENT_MAX_FILES = 30;
/** no máximo por resposta: a IA não despeja o catálogo inteiro */
export const AGENT_MAX_FILES_PER_TURN = 3;

export interface AiAgent extends AiAgentConfig {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const AGENT_MAX_STAGES = 12;
export const AGENT_DEFAULT_MAX_REPLIES = 20;

/** Ação pedida pela IA, já conferida pelo código. */
export type AgentAction =
  | { tool: 'transfer_department'; departmentId: string; reason?: string }
  | { tool: 'handoff'; reason?: string }
  | { tool: 'add_tag'; tagId: string }
  | { tool: 'set_contact_field'; field: ContactField; value: string }
  | { tool: 'close'; closeReasonId?: string; outcome?: 'won' | 'lost' }
  /** arquivo do agente (docs/agente-ia.md#arquivos); `name` para a nota interna */
  | { tool: 'send_file'; fileId: string; name: string };

/** Resultado de uma rodada do agente (também o que o simulador mostra). */
export interface AgentTurn {
  reply: string;
  /** etapa depois desta rodada */
  stageId: string;
  actions: AgentAction[];
  /** o que a IA pediu e o código recusou (alvo não liberado, etapa inexistente) */
  rejected: string[];
  /** a IA disse que o assunto terminou */
  done: boolean;
  /** trechos dos documentos do agente consultados nesta rodada (o simulador mostra; o fluxo não) */
  sources?: KnowledgeHit[];
  /** termos que a busca usou além da pergunta (a pergunta reescrita com o vocabulário do documento) */
  searchTerms?: string;
  /** modo documento inteiro: leu os documentos completos (caracteres somados) em vez de trechos */
  readFull?: { docs: number; chars: number };
}

// ---------- resposta em várias mensagens — docs/agente-ia.md#várias-mensagens ----------

/** Teto de mensagens por rodada: o que passar disso vai junto na última. */
export const AGENT_REPLY_MAX_PARTS = 5;

/** Linha que é só separador (`---`, `///`, `|||`, `***`, `===`, `—`): a IA quis outra mensagem. */
const SEPARATOR_LINE = /^\s*(?:[-–—_*=/|\\~•.]\s*){1,}$/;
/** Item de lista: fica grudado no anterior (lista não vira uma mensagem por item). */
const LIST_ITEM = /^\s*(?:[-*•▪▫◦‣→✅✔☑️❌🔹🔸👉]|\d{1,2}[.)º°]|[a-z][)])\s+/u;

/**
 * Corta a resposta do agente em mensagens separadas, como uma pessoa digitaria no WhatsApp.
 * O modelo responde uma vez por rodada; quando quer "mandar 4 mensagens" ele as junta com
 * quebra de linha, linha em branco ou um separador (`---`, `///`). Aqui cada uma vira um envio.
 *
 * Fica junto: itens de lista (com a frase que os apresenta) e a linha que termina em ":" com a
 * seguinte. Só vale para texto da IA — Conteúdo do fluxo e atendente saem como foram escritos.
 */
export function splitAgentReply(reply: string, max = AGENT_REPLY_MAX_PARTS): string[] {
  const lines = reply.replace(/\r\n?/g, '\n').split('\n');
  const parts: string[][] = [];
  let open = false; // a linha anterior termina em ":" — a próxima continua a mesma mensagem
  let cur: string[] | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim() || SEPARATOR_LINE.test(line)) { cur = null; open = false; continue; }
    if (cur && (open || LIST_ITEM.test(line))) {
      cur.push(line);
    } else {
      cur = [line];
      parts.push(cur);
    }
    open = /:\s*$/.test(line);
  }
  const msgs = parts.map((p) => p.join('\n').trim()).filter(Boolean);
  if (msgs.length <= max) return msgs;
  return [...msgs.slice(0, max - 1), msgs.slice(max - 1).join('\n\n')];
}

// ---------- documentos do agente (RAG) — docs/agente-ia.md#documentos ----------

export const KNOWLEDGE_MAX_FILE_MB = 10;

/**
 * `search` = a cada resposta busca os trechos da pergunta (barato; pode não achar quando o cliente
 * usa outras palavras). `full` = manda o texto inteiro dos documentos (acha tudo; cada resposta
 * custa bem mais tokens). docs/agente-ia.md#documento-inteiro
 */
export type AgentDocsMode = 'search' | 'full';
export const AGENT_DOCS_MODES: Record<AgentDocsMode, string> = {
  search: 'Buscar os trechos da pergunta',
  full: 'Ler o documento inteiro a cada resposta',
};
/** Teto do modo documento inteiro (~70 mil tokens). Acima disso o agente volta para a busca. */
export const KNOWLEDGE_FULL_MAX_CHARS = 250_000;
/** Estimativa grosseira para a tela: ~4 caracteres por token em português. */
export const approxTokens = (chars: number) => Math.round(chars / 4);
export const KNOWLEDGE_MAX_DOCS = 20;
/** ~300 páginas de texto corrido por documento */
export const KNOWLEDGE_MAX_CHARS = 600_000;
export const KNOWLEDGE_ACCEPT = '.pdf,.docx,.txt,.md';

/**
 * `ready` = busca por palavra pronta. `embedded` diz se a busca por significado também está
 * (depende de `AI_EMBED_API_KEY`; sem ela, só a busca por palavra).
 */
export type KnowledgeDocStatus = 'ready' | 'failed';

export interface AgentKnowledgeDoc {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  chars: number;
  chunks: number;
  status: KnowledgeDocStatus;
  error: string | null;
  /** trechos já com embedding (busca por significado) */
  embedded: number;
  createdAt: string;
}

/** Trecho encontrado para uma pergunta. */
export interface KnowledgeHit {
  docId: string;
  docName: string;
  position: number;
  heading: string | null;
  text: string;
  /** por onde achou: palavra, significado ou os dois */
  via: ('keyword' | 'semantic')[];
}
