import { describe, expect, it } from 'vitest';
import { alignWords, billedSeconds } from '../src/modules/ai/providers/transcribe';

const w = (word: string, start: number, end: number) => ({ word, start, end });

describe('alignWords (tempo de cada palavra da transcrição)', () => {
  it('casa ignorando pontuação, maiúscula e acento', () => {
    expect(alignWords('Olá, tem dipirona?', [w('olá', 0, 0.4), w('Tem', 0.5, 0.7), w('dipirona', 0.8, 1.234)]))
      .toEqual([[0, 0.4], [0.5, 0.7], [0.8, 1.23]]);
  });

  it('palavra que não casa fica sem tempo e o resto continua alinhado', () => {
    expect(alignWords('R$ 50 reais', [w('50', 1, 1.2), w('reais', 1.3, 1.6)])).toEqual([null, [1, 1.2], [1.3, 1.6]]);
    expect(alignWords('quero isso', [w('quero', 0, 0.3), w('aquilo', 0.4, 0.8), w('isso', 0.9, 1)])).toEqual([[0, 0.3], [0.9, 1]]);
  });

  it('junta palavras que o modelo quebrou e o texto escreveu juntas', () => {
    expect(alignWords('o guarda-chuva', [w('o', 0, 0.1), w('guarda', 0.2, 0.5), w('chuva', 0.5, 0.9)])).toEqual([[0, 0.1], [0.2, 0.9]]);
  });
});

describe('billedSeconds: mínimo de 10 s por pedido no Groq', () => {
  it('Groq: áudio curto conta 10 s; longo conta a duração', () => {
    expect(billedSeconds(3, 'https://api.groq.com/openai/v1')).toBe(10);
    expect(billedSeconds(42, 'https://api.groq.com/openai/v1')).toBe(42);
  });
  it('OpenAI: cobra a duração', () => {
    expect(billedSeconds(3, 'https://api.openai.com/v1')).toBe(3);
  });
});
