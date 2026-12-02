import { describe, expect, it } from 'vitest';
import {
  fillReplyFields, initialReplyValues, missingReplyFields, replyFieldErrors, replyFieldKey, replyFieldTokens,
  replyNeedsForm, sanitizeReplyFields, unknownReplyVariables, type ReplyField,
} from '@atendo/shared';

/** Campos para preencher nas respostas rápidas (docs/respostas-rapidas.md#campos-para-preencher). */
const CAMPOS: ReplyField[] = [
  { key: 'apto', label: 'Apto', type: 'text', required: true, source: 'apartamento' },
  { key: 'data', label: 'Data', type: 'date', now: true },
  { key: 'bloco', label: 'Bloco', type: 'select', options: [{ label: 'A' }, { label: 'B', text: 'Bloco B (fundos)' }] },
  { key: 'artigos', label: 'Artigos', type: 'multi', options: [{ label: 'Art. 12', text: 'Art. 12 – barulho após 22h' }, { label: 'Art. 18' }] },
];
const TEXTO = 'Unidade {{campo.apto}} – {{campo.bloco}}\nData: {{campo.data}}\nMorador: {{contact.name}}\n{{campo.artigos}}';

describe('campos para preencher', () => {
  it('resposta sem campos e sem foto na hora não abre formulário', () => {
    expect(replyNeedsForm({ fields: [], askMedia: false })).toBe(false);
    expect(replyNeedsForm({ fields: null })).toBe(false);
    expect(replyNeedsForm({ fields: CAMPOS })).toBe(true);
    expect(replyNeedsForm({ askMedia: true })).toBe(true);
  });

  it('chave a partir do rótulo', () => {
    expect(replyFieldKey('Número do Apto')).toBe('numero_do_apto');
    expect(replyFieldKey('!!!')).toBe('campo');
  });

  it('acha os campos usados no texto, com filtro, sem repetir', () => {
    expect(replyFieldTokens('{{campo.a}} {{ campo.b | upper }} {{campo.a}} {{contact.name}}')).toEqual(['a', 'b']);
  });

  it('modelo coerente não tem erro', () => {
    expect(replyFieldErrors(TEXTO, CAMPOS)).toEqual([]);
  });

  it('campo no texto sem ter sido criado, e criado sem estar no texto, bloqueiam', () => {
    const e = replyFieldErrors('{{campo.apto}} {{campo.hora}}', [CAMPOS[0], { key: 'sobra', label: 'Sobra', type: 'text' }]);
    expect(e.some((x) => x.includes('{{campo.hora}}'))).toBe(true);
    expect(e.some((x) => x.includes('"Sobra"'))).toBe(true);
  });

  it('lista sem opção e chave repetida bloqueiam', () => {
    const e = replyFieldErrors('{{campo.x}}', [{ key: 'x', label: 'X', type: 'select', options: [] }, { key: 'x', label: 'X2', type: 'text' }]);
    expect(e.some((x) => x.includes('pelo menos uma opção'))).toBe(true);
    expect(e.some((x) => x.includes('mesma chave'))).toBe(true);
  });

  it('preenche: data em dd/mm/aaaa, opção pelo texto, vários em linhas; o resto fica para a API', () => {
    const out = fillReplyFields(TEXTO, CAMPOS, { apto: '302', data: '2026-12-01', bloco: 'B', artigos: ['Art. 12', 'Art. 18'] });
    expect(out).toBe('Unidade 302 – Bloco B (fundos)\nData: 01/12/2026\nMorador: {{contact.name}}\nArt. 12 – barulho após 22h\nArt. 18');
  });

  it('o que a pessoa digita não vira variável no envio', () => {
    expect(fillReplyFields('{{campo.apto}}', CAMPOS, { apto: '{{empresa}}' })).toBe('{ {empresa} }');
  });

  it('filtros valem no campo', () => {
    expect(fillReplyFields("{{campo.apto | upper}} {{campo.bloco || 'sem bloco'}}", CAMPOS, { apto: 'ap 1', bloco: '' })).toBe('AP 1 sem bloco');
  });

  it('obrigatório vazio aparece na lista', () => {
    expect(missingReplyFields(CAMPOS, { apto: '  ' })).toEqual(['Apto']);
    expect(missingReplyFields(CAMPOS, { apto: '1' })).toEqual([]);
  });

  it('hoje/agora só onde foi pedido', () => {
    const v = initialReplyValues(CAMPOS, new Date(2026, 11, 1, 9, 5));
    expect(v).toEqual({ apto: '', data: '2026-12-01', bloco: '', artigos: [] });
    expect(initialReplyValues([{ key: 'h', label: 'H', type: 'time', now: true }], new Date(2026, 11, 1, 9, 5))).toEqual({ h: '09:05' });
  });

  it('variável desconhecida é apontada; conhecidas e campos passam', () => {
    const body = '{{contact.name}} {{contact.apartamento}} {{contact.apartmento}} {{pix}} {{global.pix}} {{empresaa}} {{campo.x}} {{agent.name}}';
    expect(unknownReplyVariables(body, { globals: ['pix'], contactKeys: ['apartamento'] })).toEqual(['contact.apartmento', 'empresaa']);
  });

  it('normaliza o que vem de fora', () => {
    expect(sanitizeReplyFields('x')).toBeNull();
    expect(sanitizeReplyFields([
      { key: 'a', label: ' A ', type: 'select', options: [{ label: 'um' }, { label: '' }], now: true, source: 'x y' },
      { key: 'b', label: 'B', type: 'inventado' },
      { key: 'c', label: 'C', type: 'date', now: true, required: true, source: 'apartamento' },
    ])).toEqual([
      { key: 'a', label: 'A', type: 'select', options: [{ label: 'um' }] },
      { key: 'c', label: 'C', type: 'date', required: true, now: true, source: 'apartamento' },
    ]);
  });
});
