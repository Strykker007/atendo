/** Contrato único de IA. Fora do adapter ninguém sabe se é OpenAI, Anthropic ou outro. */
export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
  /** fotos junto do texto (leitura de foto, docs/agente-ia.md#fotos-do-cliente): base64 sem prefixo */
  images?: { mimeType: string; data: string }[];
}

/** Mensagens no formato Chat Completions (OpenAI, Groq, Gemini compatível): foto vira `image_url` em data URL. */
export function chatMessages(system: string, messages: AiMessage[]) {
  return [
    { role: 'system', content: system },
    ...messages.map((m) => (m.images?.length
      ? { role: m.role, content: [{ type: 'text', text: m.content }, ...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mimeType};base64,${i.data}` } }))] }
      : { role: m.role, content: m.content })),
  ];
}

export interface AiRequest {
  /** instruções de sistema: papel, limites, o que não pode inventar */
  system: string;
  messages: AiMessage[];
  maxTokens: number;
  temperature?: number;
  model?: string;
  /** aborta a chamada: o contato está esperando no WhatsApp */
  timeoutMs: number;
  /**
   * Chave do próprio cliente (`ai_credentials`). Presente = endpoint **oficial** do fornecedor,
   * ignorando `AI_BASE_URL` (que é configuração da plataforma, não do cliente).
   */
  apiKey?: string;
  /**
   * Os primeiros N caracteres de `system` são iguais em toda rodada (persona, regras, base,
   * documentos): a Anthropic marca esse trecho para o cache; os outros fornecedores fazem cache
   * de prefixo sozinhos e ignoram o campo.
   */
  cachePrefixChars?: number;
}

export interface AiCompletion {
  text: string;
  model: string;
  /** entrada **toda**, inclusive o que veio do cache */
  tokensIn: number;
  tokensOut: number;
  /** parte de `tokensIn` lida do cache do fornecedor */
  tokensCacheRead?: number;
  /** parte de `tokensIn` gravada no cache nesta chamada (só Anthropic informa/cobra) */
  tokensCacheWrite?: number;
}

export interface AiProvider {
  readonly kind: string;
  /** modelo da plataforma (`AI_MODEL` ou o mais barato do adapter) */
  readonly defaultModel: string;
  complete(req: AiRequest): Promise<AiCompletion>;
  /** confere a chave do cliente (e o modelo, se informado) sem gastar token; lança com a mensagem do fornecedor */
  verify(apiKey: string, model?: string): Promise<void>;
}
