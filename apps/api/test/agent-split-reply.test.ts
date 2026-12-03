import { describe, expect, it } from 'vitest';
// fonte direto: dispensa o build do shared para rodar o teste
import { splitAgentReply } from '../../../packages/shared/src/ai-agent';

describe('splitAgentReply', () => {
  it('quebra de linha simples vira mensagens separadas', () => {
    expect(splitAgentReply('Oi, Maria!\nTudo bem?\nAqui é a Ana.\nComo posso ajudar?')).toEqual(['Oi, Maria!', 'Tudo bem?', 'Aqui é a Ana.', 'Como posso ajudar?']);
  });
  it('linha em branco e separadores também cortam', () => {
    expect(splitAgentReply('Primeira\n\nSegunda\n---\nTerceira\n///\nQuarta')).toEqual(['Primeira', 'Segunda', 'Terceira', 'Quarta']);
  });
  it('lista fica junta com a frase que a apresenta', () => {
    expect(splitAgentReply('Temos 3 planos:\n- Básico R$ 49\n- Pro R$ 99\n- Max R$ 199\nQual te interessa?')).toEqual([
      'Temos 3 planos:\n- Básico R$ 49\n- Pro R$ 99\n- Max R$ 199',
      'Qual te interessa?',
    ]);
    expect(splitAgentReply('Opções\n1. Pix\n2) Cartão')).toEqual(['Opções\n1. Pix\n2) Cartão']);
  });
  it('linha terminada em ":" leva a seguinte junto', () => {
    expect(splitAgentReply('Nosso endereço:\nRua A, 10 - Centro\nTe espero!')).toEqual(['Nosso endereço:\nRua A, 10 - Centro', 'Te espero!']);
  });
  it('barra no meio do texto não corta', () => {
    expect(splitAgentReply('Custa R$ 30/mês e/ou R$ 300/ano')).toEqual(['Custa R$ 30/mês e/ou R$ 300/ano']);
  });
  it('passa do teto: o resto vai na última', () => {
    const r = splitAgentReply('a\nb\nc\nd\ne\nf\ng');
    expect(r).toHaveLength(5);
    expect(r[4]).toBe('e\n\nf\n\ng');
  });
  it('vazio não gera mensagem', () => {
    expect(splitAgentReply('')).toEqual([]);
    expect(splitAgentReply('\n---\n  \n')).toEqual([]);
  });
});
