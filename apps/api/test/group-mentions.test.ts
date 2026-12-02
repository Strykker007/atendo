import { describe, expect, it } from 'vitest';
import { mencionaONumero } from '../src/modules/conversations/mentions';
import { lidDoJid, mencionados } from '../src/modules/whatsapp/providers/evolution.provider';

// docs/grupos.md#menções
describe('menções em grupo', () => {
  it('lê o mentionedJid dentro do tipo da mensagem e no topo do webhook, sem repetir', () => {
    const msg = { imageMessage: { caption: 'oi @1', contextInfo: { mentionedJid: ['193716698529990@lid'] } } };
    expect(mencionados(msg, { mentionedJid: ['193716698529990@lid', '556292213102@s.whatsapp.net'] }))
      .toEqual(['193716698529990@lid', '556292213102@s.whatsapp.net']);
    expect(mencionados({ conversation: 'sem menção' })).toEqual([]);
  });

  it('LID do participante: tira o :device e ignora telefone', () => {
    expect(lidDoJid('212605595570367:12@lid')).toBe('212605595570367@lid');
    expect(lidDoJid('556292213102@s.whatsapp.net')).toBeUndefined();
    expect(lidDoJid(undefined)).toBeUndefined();
  });

  it('menciona o número pelo LID guardado ou pelo telefone (com e sem o nono dígito)', () => {
    const numero = { phone: '5562992213102', waLid: '212605595570367@lid' };
    expect(mencionaONumero(['212605595570367@lid'], numero)).toBe(true);
    expect(mencionaONumero(['212605595570367:3@lid'], numero)).toBe(true);
    expect(mencionaONumero(['556292213102@s.whatsapp.net'], numero)).toBe(true);
    expect(mencionaONumero(['999@lid', '556200000000@s.whatsapp.net'], numero)).toBe(false);
    expect(mencionaONumero(undefined, numero)).toBe(false);
  });

  it('sem LID aprendido, menção por @lid não bate (não chuta)', () => {
    expect(mencionaONumero(['212605595570367@lid'], { phone: '556292213102', waLid: null })).toBe(false);
  });
});
