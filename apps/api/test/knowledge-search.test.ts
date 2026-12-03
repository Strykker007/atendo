import { describe, expect, it } from 'vitest';
import { chunkText, fuse, keywordTerms, paragraphs, parseExpansion, selectiveTerms } from '../src/modules/ai/knowledge-text';
import { fullDocumentLines } from '../src/modules/ai/agent-prompt';

/**
 * Formato real de regimento de condomínio (o do ID Vida Urbana, 02/12/2026): títulos numerados em
 * caixa alta, às vezes em duas linhas, sumário com pontilhado e cabeçalho repetido em cada página.
 */
const PAGINAS = [
  `Regimento Interno – ID VIDA URBANA
SUMÁRIO
4. PROIBIÇÕES AOS CONDÔMINOS ................................................. 11
20. DOS ESPAÇOS DE EVENTOS (02º PAVTO - LAZER) ........................... 39
28. SPA / HIDROMASSAGEM (38º PAVTO) ........................................ 52`,
  `Regimento Interno – ID VIDA URBANA
4. PROIBIÇÕES AOS CONDÔMINOS
4.29. Ter comportamento libidinoso nas áreas comuns do Condomínio, inclusive dentro do Elevador.
4.37. Circular despido e/ou sem camisa ou em trajes de banho nas áreas comuns do Condomínio
(elevadores, sala de jogos, academia, entre outros). Excetuando-se as seguintes áreas de lazer: sauna e piscinas.`,
  `Regimento Interno – ID VIDA URBANA
20. DOS ESPAÇOS DE EVENTOS (02º PAVTO - LAZER): ESPAÇO GOURMET 01 (CHOPP),
ESPAÇO GOURMET 02 (WINE), ESPAÇO GOURMET 03 (GIN BAR)
20.36. Os espaços funcionarão em regime de aluguel, cujos valores serão calculados tomandose por base o salário mínimo vigente. As taxas ficam estipuladas em:
• Espaço Gourmet 01 (Chopp): 20% (vinte por cento);`,
  `Regimento Interno – ID VIDA URBANA
28. SPA / HIDROMASSAGEM (38º PAVTO)
28.3. Para utilização da SPA / Hidromassagem, será cobrada uma taxa, a título de uso, à razão 06% (seis por cento) do salário mínimo vigente à época, por cada período, cujo
Regimento Interno – ID VIDA URBANA
pagamento será cobrado no próximo boleto condominial.`,
].join('\n\n');

describe('documento com títulos numerados', () => {
  it('tira o cabeçalho que se repete em toda página, inclusive no meio do artigo', () => {
    const p = paragraphs(PAGINAS);
    expect(p.some((x) => x.includes('Regimento Interno – ID VIDA URBANA'))).toBe(false);
    expect(p).toContain('28.3. Para utilização da SPA / Hidromassagem, será cobrada uma taxa, a título de uso, à razão 06% (seis por cento) do salário mínimo vigente à época, por cada período, cujo pagamento será cobrado no próximo boleto condominial.');
  });
  it('junta o título numerado quebrado em duas linhas', () => {
    expect(paragraphs(PAGINAS)).toContain('20. DOS ESPAÇOS DE EVENTOS (02º PAVTO - LAZER): ESPAÇO GOURMET 01 (CHOPP), ESPAÇO GOURMET 02 (WINE), ESPAÇO GOURMET 03 (GIN BAR)');
  });
  it('cada trecho leva o título do capítulo; o sumário não vira título', () => {
    const chunks = chunkText(PAGINAS);
    const nudez = chunks.find((c) => c.text.includes('4.37.'));
    const hidro = chunks.find((c) => c.text.includes('28.3.'));
    const gourmet = chunks.find((c) => c.text.includes('20.36.'));
    expect(nudez?.heading).toBe('4. PROIBIÇÕES AOS CONDÔMINOS');
    expect(hidro?.heading).toBe('28. SPA / HIDROMASSAGEM (38º PAVTO)');
    expect(gourmet?.heading).toMatch(/^20\. DOS ESPAÇOS DE EVENTOS .*GIN BAR\)$/);
    expect(chunks.find((c) => c.text.includes('SUMÁRIO'))?.heading ?? null).toBeNull();
  });
  it('item numerado comum ("1. Fulano") não vira título', () => {
    const chunks = chunkText('Lista de presença\n1. Maria da Silva, apto 101.\n2. João Souza, apto 202.');
    expect(chunks.every((c) => c.heading === null)).toBe(true);
  });
});

describe('selectiveTerms', () => {
  const terms = ['posso:*', 'andar:*', 'portaria:*', 'despido:*'];
  it('tira o termo que aparece em quase todo trecho ("portaria" num regimento)', () => {
    expect(selectiveTerms(terms, [3, 20, 45, 1], 137)).toEqual(['posso:*', 'andar:*', 'despido:*']);
  });
  it('tira termo que não aparece em nenhum trecho', () => {
    expect(selectiveTerms(terms, [0, 0, 5, 1], 137)).toEqual(['portaria:*', 'despido:*']);
  });
  it('documento pequeno não filtra por frequência', () => {
    expect(selectiveTerms(terms, [5, 5, 5, 0], 6)).toEqual(['posso:*', 'andar:*', 'portaria:*']);
  });
});

describe('pergunta reescrita', () => {
  it('limpa a resposta do modelo: uma linha, sem aspas nem prefixo', () => {
    expect(parseExpansion('Termos: "nudez, despido, trajes"\nExplicação: …')).toBe('nudez, despido, trajes');
    expect(parseExpansion('```\n- hidromassagem, spa\n```')).toBe('hidromassagem, spa');
    expect(parseExpansion('   ')).toBe('');
    expect(parseExpansion('x'.repeat(500))).toHaveLength(300);
  });
  it('os termos do documento viram termos de busca ("andar nu" acha "despido")', () => {
    expect(keywordTerms('posso andar nu na portaria?\nnudez, despido, trajes de banho')).toEqual(
      expect.arrayContaining(['nudez:*', 'despido:*', 'trajes:*', 'banho:*']),
    );
  });
});

describe('fuse com várias buscas por significado', () => {
  it('soma a pergunta e a versão reescrita; "via" não repete', () => {
    const r = fuse(['a'], [['b', 'c'], ['c', 'd']]);
    expect(r[0]).toEqual({ id: 'c', via: ['semantic'] });
    expect(r.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('documento inteiro no prompt', () => {
  it('manda o texto completo e pede para procurar pelo assunto', () => {
    const l = fullDocumentLines([{ name: 'Regimento.pdf', text: '4.37. Circular despido…' }]).join('\n');
    expect(l).toContain('=== Regimento.pdf ===\n4.37. Circular despido…');
    expect(l).toContain('procure pelo assunto');
    expect(l).toContain('Responda TODAS as partes da pergunta');
  });
});
