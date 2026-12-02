/**
 * Campos para preencher nas respostas rápidas (docs/respostas-rapidas.md#campos-para-preencher).
 *
 * Uma resposta comum só tem `{{variáveis}}` que o sistema resolve sozinho (nome do contato,
 * empresa…). Um MODELO declara campos que só quem envia sabe — apartamento, hora, artigos — e,
 * ao escolher, abre um formulário. Quem decide se há formulário é a lista `fields` salva na
 * resposta, nunca o texto: lista vazia = resposta rápida comum, como sempre foi.
 *
 * No texto o campo aparece como `{{campo.<chave>}}` (aceita os filtros de sempre). O front troca
 * os campos antes de enviar; o resto das variáveis segue para a API, que resolve no envio.
 */
import { applyVariableFilters, attributeVarKey, CONTACT_FIXED_KEYS, parseVariableExpr } from './variables.js';

export const REPLY_FIELD_PREFIX = 'campo.';
export const REPLY_FIELDS_MAX = 20;
export const REPLY_FIELD_OPTIONS_MAX = 50;
export const REPLY_FIELD_VALUE_MAX = 2000;

export type ReplyFieldType = 'text' | 'number' | 'date' | 'time' | 'select' | 'multi' | 'longtext';
export const REPLY_FIELD_TYPES: { id: ReplyFieldType; label: string }[] = [
  { id: 'text', label: 'Texto curto' },
  { id: 'longtext', label: 'Texto longo' },
  { id: 'number', label: 'Número' },
  { id: 'date', label: 'Data' },
  { id: 'time', label: 'Hora' },
  { id: 'select', label: 'Lista (escolhe um)' },
  { id: 'multi', label: 'Lista (escolhe vários)' },
];

/** Opção de lista. `text`: o que entra na mensagem (ex.: o artigo inteiro); vazio = o próprio rótulo. */
export interface ReplyFieldOption { label: string; text?: string }

export interface ReplyField {
  /** chave usada em `{{campo.<key>}}` — minúsculas, números e `_` */
  key: string;
  label: string;
  type: ReplyFieldType;
  required?: boolean;
  /** `select`/`multi` */
  options?: ReplyFieldOption[];
  /** `date`/`time`: já começa com hoje/agora */
  now?: boolean;
  /**
   * Campo da ficha que vira ATALHO ao lado do campo (nunca preenche sozinho): um dos fixos
   * (`name`, `first_name`, `phone`, `email`, `address`, `note1`, `note2`) ou a chave de um
   * campo livre (`attributeVarKey` do rótulo).
   */
  source?: string;
}

/** Valores digitados: texto, ou a lista de rótulos escolhidos no `multi`. */
export type ReplyFieldValues = Record<string, string | string[]>;

/** Chave a partir do rótulo: "Número do apto" → `numero_do_apto`. */
export function replyFieldKey(label: string) {
  return attributeVarKey(label).slice(0, 40) || 'campo';
}

const TOKEN = /\{\{([^{}]+)\}\}/g;

/** Chaves `campo.x` usadas no texto (sem repetir, na ordem em que aparecem). */
export function replyFieldTokens(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(TOKEN)) {
    const expr = parseVariableExpr(m[1]);
    if (expr?.key.startsWith(REPLY_FIELD_PREFIX)) {
      const k = expr.key.slice(REPLY_FIELD_PREFIX.length);
      if (!out.includes(k)) out.push(k);
    }
  }
  return out;
}

/** O modelo tem formulário? (campos declarados ou foto pedida na hora) */
export const replyNeedsForm = (r: { fields?: ReplyField[] | null; askMedia?: boolean | null }) => !!(r.fields?.length || r.askMedia);

/**
 * Problemas que impedem salvar o modelo: campo usado no texto e não criado, campo criado e
 * não usado, chave repetida/inválida, lista sem opção. Mesma regra no editor e na API.
 */
export function replyFieldErrors(body: string, fields: ReplyField[]): string[] {
  const errs: string[] = [];
  if (fields.length > REPLY_FIELDS_MAX) errs.push(`No máximo ${REPLY_FIELDS_MAX} campos por resposta.`);
  const keys = new Set<string>();
  for (const f of fields) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(f.key)) errs.push(`Campo "${f.label}": chave inválida (${f.key}).`);
    if (keys.has(f.key)) errs.push(`Dois campos com a mesma chave: ${f.key}.`);
    keys.add(f.key);
    if (!f.label.trim()) errs.push(`Há um campo sem nome (${f.key}).`);
    if ((f.type === 'select' || f.type === 'multi') && !f.options?.some((o) => o.label.trim())) errs.push(`Campo "${f.label}": a lista precisa de pelo menos uma opção.`);
    if ((f.options?.length ?? 0) > REPLY_FIELD_OPTIONS_MAX) errs.push(`Campo "${f.label}": no máximo ${REPLY_FIELD_OPTIONS_MAX} opções.`);
  }
  const usados = replyFieldTokens(body);
  for (const k of usados) if (!keys.has(k)) errs.push(`{{campo.${k}}} está no texto, mas esse campo não foi criado.`);
  for (const f of fields) if (!usados.includes(f.key)) errs.push(`O campo "${f.label}" foi criado, mas não está no texto — insira {{campo.${f.key}}} ou exclua o campo.`);
  return errs;
}

/**
 * Variáveis do texto que o sistema não conhece (erro de digitação vira vazio no envio, em
 * silêncio). `known`: chaves válidas além das do sistema — globais da empresa e campos livres
 * da ficha (`contact.<chave>`) já usados em algum contato.
 */
export function unknownReplyVariables(body: string, known: { globals: string[]; contactKeys: string[] }): string[] {
  const sistema = new Set(['contact.name', 'contact.first_name', 'contact.last_name', 'contact.phone', 'contact.email', 'contact.address', 'contact.note1', 'contact.note2', 'empresa', 'company.name', 'saudacao', 'greeting', 'agent.name']);
  const globais = new Set(known.globals);
  const ficha = new Set(known.contactKeys);
  const out: string[] = [];
  for (const m of body.matchAll(TOKEN)) {
    const expr = parseVariableExpr(m[1]);
    if (!expr || expr.key.startsWith(REPLY_FIELD_PREFIX)) continue;
    const k = expr.key;
    const ok = sistema.has(k)
      || (k.startsWith('contact.') && ficha.has(k.slice(8)))
      || (k.startsWith('global.') && globais.has(k.slice(7)))
      || globais.has(k);
    if (!ok && !out.includes(k)) out.push(k);
  }
  return out;
}

/** "2026-12-01" → "01/12/2026". */
const dataBR = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v);

/** Valor do campo como entra na mensagem. */
export function formatReplyFieldValue(f: ReplyField, raw: string | string[] | undefined): string {
  if (raw === undefined) return '';
  if (f.type === 'multi') {
    const escolhidos = Array.isArray(raw) ? raw : [raw];
    return (f.options ?? []).filter((o) => escolhidos.includes(o.label)).map((o) => o.text?.trim() || o.label).join('\n');
  }
  const v = (Array.isArray(raw) ? raw.join(', ') : raw).trim();
  if (f.type === 'select') {
    const o = f.options?.find((x) => x.label === v);
    return o ? o.text?.trim() || o.label : v;
  }
  if (f.type === 'date') return dataBR(v);
  return v;
}

/**
 * O que a pessoa digitou não pode virar variável no envio: `{{` vira `{ {` (senão "{{empresa}}"
 * digitado num campo seria trocado pela API).
 */
const neutro = (v: string) => v.replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }').slice(0, REPLY_FIELD_VALUE_MAX);

/** Troca `{{campo.x}}` (com filtros) pelos valores. As outras variáveis ficam para a API. */
export function fillReplyFields(body: string, fields: ReplyField[], values: ReplyFieldValues): string {
  const porChave = new Map(fields.map((f) => [f.key, f]));
  return body.replace(TOKEN, (full, inner: string) => {
    const expr = parseVariableExpr(inner);
    if (!expr?.key.startsWith(REPLY_FIELD_PREFIX)) return full;
    const f = porChave.get(expr.key.slice(REPLY_FIELD_PREFIX.length));
    if (!f) return full;
    const v = formatReplyFieldValue(f, values[f.key]);
    return neutro(applyVariableFilters(v, expr.filters) ?? '');
  });
}

/** Rótulos dos obrigatórios vazios. */
export function missingReplyFields(fields: ReplyField[], values: ReplyFieldValues): string[] {
  return fields.filter((f) => {
    if (!f.required) return false;
    const v = values[f.key];
    return Array.isArray(v) ? v.length === 0 : !(v ?? '').trim();
  }).map((f) => f.label);
}

/** Valores iniciais: vazio, ou hoje/agora nos campos de data/hora marcados (no fuso do navegador). */
export function initialReplyValues(fields: ReplyField[], now = new Date()): ReplyFieldValues {
  const pad = (n: number) => String(n).padStart(2, '0');
  const out: ReplyFieldValues = {};
  for (const f of fields) {
    if (f.type === 'multi') out[f.key] = [];
    else if (f.now && f.type === 'date') out[f.key] = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    else if (f.now && f.type === 'time') out[f.key] = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    else out[f.key] = '';
  }
  return out;
}

/** Fontes da ficha que um campo pode oferecer como atalho (as fixas; os campos livres vêm à parte). */
export const REPLY_FIELD_FIXED_SOURCES: { key: (typeof CONTACT_FIXED_KEYS)[number]; label: string }[] = [
  { key: 'name', label: 'Nome' },
  { key: 'first_name', label: 'Primeiro nome' },
  { key: 'last_name', label: 'Último sobrenome' },
  { key: 'phone', label: 'Telefone' },
  { key: 'email', label: 'E-mail' },
  { key: 'address', label: 'Endereço' },
  { key: 'note1', label: 'Observação 1' },
  { key: 'note2', label: 'Observação 2' },
];

/**
 * Normaliza o que veio de fora (API, arquivo importado): só o que o formato conhece, com
 * tamanhos limitados. Devolve `null` se não for uma lista.
 */
export function sanitizeReplyFields(raw: unknown): ReplyField[] | null {
  if (!Array.isArray(raw)) return null;
  const tipos = new Set(REPLY_FIELD_TYPES.map((t) => t.id));
  return raw.slice(0, REPLY_FIELDS_MAX).flatMap((x): ReplyField[] => {
    const o = x as Partial<ReplyField> | null;
    if (!o || typeof o !== 'object' || typeof o.key !== 'string' || typeof o.label !== 'string' || !tipos.has(o.type as ReplyFieldType)) return [];
    const options = Array.isArray(o.options)
      ? o.options.slice(0, REPLY_FIELD_OPTIONS_MAX).flatMap((op) => (op && typeof op.label === 'string' && op.label.trim() ? [{ label: op.label.trim().slice(0, 80), ...(typeof op.text === 'string' && op.text.trim() && { text: op.text.slice(0, REPLY_FIELD_VALUE_MAX) }) }] : []))
      : undefined;
    return [{
      key: o.key.slice(0, 40),
      label: o.label.trim().slice(0, 60),
      type: o.type as ReplyFieldType,
      ...(o.required && { required: true }),
      ...(options?.length && (o.type === 'select' || o.type === 'multi') && { options }),
      ...(o.now && (o.type === 'date' || o.type === 'time') && { now: true }),
      ...(typeof o.source === 'string' && /^[a-z0-9_]{1,60}$/.test(o.source) && { source: o.source }),
    }];
  });
}
