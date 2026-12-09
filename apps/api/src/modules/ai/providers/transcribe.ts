import { env } from '../../../config/env';
import { providerError } from './retry';

/**
 * Transcrição de áudio (docs/transcricao-de-audio.md): `/audio/transcriptions` no formato da
 * OpenAI — serve para a OpenAI e para o Groq. Fica fora do `AiProvider` porque cobra por minuto,
 * não por token, e tem chave própria (a IA de texto pode estar no Anthropic ou no Ollama).
 */

/** limite do arquivo na OpenAI e no Groq (plano gratuito do Groq: 25 MB também) */
export const TRANSCRIBE_MAX_BYTES = 25 * 1024 * 1024;

export const transcribeOn = () => !!env.AI_TRANSCRIBE_API_KEY;

/** o fornecedor descobre o formato pela extensão do nome do arquivo */
const EXT: Record<string, string> = { 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'm4a', 'audio/x-m4a': 'm4a', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac' };
const extOf = (mime: string) => EXT[mime.split(';')[0].trim().toLowerCase()] ?? 'ogg';

/**
 * Áudio de voz do WhatsApp (opus) fica perto de 16 kbit/s = 2 KB por segundo. Só usado quando o
 * fornecedor não diz a duração — o custo é estimativa, não fatura.
 */
const BYTES_PER_SECOND = 2000;

/** O Groq cobra no mínimo 10 s por pedido (áudio curto de WhatsApp sai mais caro que a duração). */
const GROQ_MIN_SECONDS = 10;
export const billedSeconds = (seconds: number, baseUrl = env.AI_TRANSCRIBE_BASE_URL) => (/groq\.com/i.test(baseUrl) ? Math.max(seconds, GROQ_MIN_SECONDS) : seconds);

export const transcribeCostUsd = (seconds: number) => (billedSeconds(seconds) / 60) * env.AI_TRANSCRIBE_PRICE_PER_MIN;

/** Início e fim (segundos) de cada palavra do texto, na ordem de `text.split(/\s+/)`; null = sem tempo. */
export type TranscriptWords = ([number, number] | null)[];

/** Só os modelos Whisper devolvem o tempo de cada palavra (`verbose_json`); os gpt-4o-*-transcribe não. */
const comTempoPorPalavra = (model: string) => /whisper/i.test(model);

const normal = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Casa as palavras com tempo (sem pontuação, às vezes quebradas diferente) com as palavras do texto
 * final (com pontuação), em ordem. Palavra que não casa fica sem tempo: só não acende na tela.
 */
export function alignWords(text: string, words: { word: string; start: number; end: number }[]): TranscriptWords {
  const ws = words.map((w) => ({ n: normal(String(w.word ?? '')), s: Number(w.start), e: Number(w.end) })).filter((w) => w.n && Number.isFinite(w.s) && Number.isFinite(w.e));
  const r2 = (x: number) => Math.round(x * 100) / 100;
  let j = 0;
  return text.split(/\s+/).filter(Boolean).map((tok) => {
    const n = normal(tok);
    if (!n) return null;
    for (let k = j; k < Math.min(ws.length, j + 4); k++) {
      if (ws[k].n === n) { j = k + 1; return [r2(ws[k].s), r2(ws[k].e)] as [number, number]; }
      // "guarda-chuva" no texto e "guarda" + "chuva" nas palavras: junta as que formam o token
      let junto = ws[k].n, fim = k;
      while (junto.length < n.length && fim + 1 < ws.length && n.startsWith(junto)) junto += ws[++fim].n;
      if (junto === n) { j = fim + 1; return [r2(ws[k].s), r2(ws[fim].e)] as [number, number]; }
    }
    return null;
  });
}

export async function transcribeAudio(audio: Buffer, mime: string, timeoutMs = 60_000): Promise<{ text: string; seconds: number; model: string; words: TranscriptWords | null }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime.split(';')[0] }), `audio.${extOf(mime)}`);
  form.append('model', env.AI_TRANSCRIBE_MODEL);
  form.append('language', 'pt');
  const tempos = comTempoPorPalavra(env.AI_TRANSCRIBE_MODEL);
  form.append('response_format', tempos ? 'verbose_json' : 'json');
  // tempo de cada palavra: a tela acende a palavra que está tocando (docs/transcricao-de-audio.md)
  if (tempos) form.append('timestamp_granularities[]', 'word');
  const res = await fetch(`${env.AI_TRANSCRIBE_BASE_URL.replace(/\/+$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.AI_TRANSCRIBE_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(providerError(json).message ?? `transcrição ${res.status}`);
  // OpenAI manda `usage.seconds` (modelos por duração); Groq e whisper-1 podem mandar `duration`
  const seconds = Number(json.usage?.seconds ?? json.duration ?? json.x_groq?.duration) || audio.length / BYTES_PER_SECOND;
  const text = String(json.text ?? '').trim();
  const words = Array.isArray(json.words) && json.words.length && text ? alignWords(text, json.words) : null;
  return { text, seconds, model: env.AI_TRANSCRIBE_MODEL, words: words?.some(Boolean) ? words : null };
}
