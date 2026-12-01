import { describe, expect, it } from 'vitest';
import { contentItemErrors } from '../src/modules/flows/flow-validation';

/** Item Template do Conteúdo (docs/fluxos.md#template). */
describe('contentItemErrors — template', () => {
  const tpl = { id: 'a', kind: 'template' as const, template: { name: 'boas_vindas', language: 'pt_BR', header: {}, body: { 1: '{{contact.first_name}}' } }, templateNumberId: 'n1' };

  it('nos fluxos, template escolhido com número de origem passa', () => {
    expect(contentItemErrors([tpl], 'Conteúdo', false, true)).toEqual([]);
  });
  it('mensagem automática não aceita template', () => {
    expect(contentItemErrors([tpl], 'Boas-vindas')[0]).toContain('template só existe nos fluxos');
  });
  it('sem template escolhido ou sem número oficial: erro', () => {
    expect(contentItemErrors([{ id: 'b', kind: 'template' }], 'Conteúdo', false, true)[0]).toContain('escolha o template');
    expect(contentItemErrors([{ ...tpl, templateNumberId: undefined }], 'Conteúdo', false, true)[0]).toContain('número oficial');
  });
  it('importado de outro cliente (reconfig) não trava o salvar sem o número', () => {
    expect(contentItemErrors([{ ...tpl, templateNumberId: undefined }], 'Conteúdo', true, true)).toEqual([]);
  });
});
