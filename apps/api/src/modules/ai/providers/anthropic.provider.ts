import { BadRequestException, Injectable } from '@nestjs/common';
import { env } from '../../../config/env';
import type { AiCompletion, AiProvider, AiRequest } from '../ai.types';
import { baseUrlOr } from './base-url';
import { postWithRetry, providerError } from './retry';

const OFFICIAL = 'https://api.anthropic.com';
const baseUrl = (ownKey?: string) => (ownKey ? OFFICIAL : baseUrlOr(OFFICIAL));

/**
 * `system` em blocos: o prefixo estável leva `cache_control` (leitura a 0,1× do preço). Abaixo do
 * mínimo do modelo (4.096 tokens no Haiku 4.5) a API só não faz cache, sem erro.
 */
export function systemBlocks(system: string, cachePrefixChars?: number) {
  const cut = Math.min(cachePrefixChars ?? 0, system.length);
  if (cut <= 0) return system;
  const blocks: { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }[] = [{ type: 'text', text: system.slice(0, cut), cache_control: { type: 'ephemeral' } }];
  const rest = system.slice(cut);
  if (rest.trim()) blocks.push({ type: 'text', text: rest });
  return blocks;
}

/**
 * Anthropic Messages API. `AI_BASE_URL` permite apontar para um proxy compatível.
 * Docs: https://docs.anthropic.com/en/api/messages
 */
@Injectable()
export class AnthropicProvider implements AiProvider {
  readonly kind = 'anthropic';
  readonly defaultModel = env.AI_MODEL || 'claude-haiku-4-5-20251001';

  async complete(req: AiRequest): Promise<AiCompletion> {
    const model = req.model || this.defaultModel;
    const { res, json } = await postWithRetry(
      `${baseUrl(req.apiKey)}/v1/messages`,
      {
        headers: { 'x-api-key': req.apiKey ?? env.AI_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens,
          temperature: req.temperature,
          system: systemBlocks(req.system, req.cachePrefixChars),
          messages: req.messages.map((m) => ({
            role: m.role,
            content: m.images?.length
              ? [...m.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mimeType, data: i.data } })), { type: 'text', text: m.content }]
              : m.content,
          })),
        }),
      },
      req.timeoutMs,
    );
    if (!res.ok) throw new BadRequestException(providerError(json).message ?? `Anthropic ${res.status}`);
    const text = (json.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').trim();
    // a Anthropic separa: input_tokens é só a parte sem cache
    const read = json.usage?.cache_read_input_tokens ?? 0;
    const write = json.usage?.cache_creation_input_tokens ?? 0;
    return { text, model: json.model ?? model, tokensIn: (json.usage?.input_tokens ?? 0) + read + write, tokensOut: json.usage?.output_tokens ?? 0, tokensCacheRead: read, tokensCacheWrite: write };
  }

  async verify(apiKey: string, model?: string) {
    const res = await fetch(`${OFFICIAL}/v1/models${model ? `/${encodeURIComponent(model)}` : ''}`, {
      signal: AbortSignal.timeout(10_000),
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    });
    if (res.ok) return;
    const json = (await res.json().catch(() => ({}))) as any;
    if (res.status === 401) throw new BadRequestException('Chave da Anthropic recusada. Confira se copiou a chave inteira e se ela não foi revogada.');
    if (res.status === 404 && model) throw new BadRequestException(`O modelo "${model}" não existe ou não está liberado para esta chave.`);
    throw new BadRequestException(providerError(json).message ?? `Anthropic ${res.status}`);
  }
}
