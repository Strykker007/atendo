import type { Prisma } from '@prisma/client';

/**
 * Chaves do payload do provider que não se gravam em `messages.raw`: miniatura em base64 que a
 * Evolution manda em toda imagem, documento, localização e prévia de link. Era ~metade do tamanho
 * da tabela (auditoria de 01/12/2026, docs/escalabilidade.md#payload-bruto) e nada lê depois de
 * gravado — a miniatura da mensagem citada é usada ANTES (inbound.processor), a partir do payload
 * em memória. O resto do `raw` (sha da figurinha, segredo da edição, `source`, template) fica.
 */
const FORA = new Set(['jpegThumbnail']);

/** Cópia do payload sem as miniaturas. `undefined`/`null` passam direto. */
export function slimRaw<T>(raw: T): T {
  if (raw === null || raw === undefined || typeof raw !== 'object') return raw;
  if (Array.isArray(raw)) return raw.map((v) => slimRaw(v)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORA.has(k)) continue;
    out[k] = slimRaw(v);
  }
  return out as T;
}

/** Atalho para gravar no Prisma. */
export const rawForDb = (raw: unknown) => slimRaw(raw) as Prisma.InputJsonValue;
