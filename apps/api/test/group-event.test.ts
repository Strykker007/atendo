import { describe, expect, it } from 'vitest';
import { MessageType } from '@atendo/shared';
import { EvolutionProvider, parseGroupParticipants } from '../src/modules/whatsapp/providers/evolution.provider';
import { mensagemTecnica } from '../src/modules/whatsapp/providers/evolution-content';
import { stripGroupEvents, hasGroupEvent } from '../src/modules/whatsapp/group-filter';
import { acaoDoEvento, chaveDoEvento, listaDeNomes, telefoneLegivel, textoDoEvento } from '../src/modules/conversations/group-event';

const G = '120363422953947460@g.us';
const ctxInfo = { messageContextInfo: { threadId: [], messageSecret: { 0: 61, 1: 194 } } };

describe('mensagemTecnica — avisos que não são bolha (payloads reais de produção, nov/2026)', () => {
  it('histórico compartilhado ao adicionar alguém no grupo (o caso "Vitória" da ID Vida Urbana)', () => {
    expect(mensagemTecnica({
      ...ctxInfo,
      messageHistoryNotice: { messageHistoryMetadata: { messageCount: { low: 50 }, historyReceivers: ['156547380420673@lid'] } },
      senderKeyDistributionMessage: { groupId: G, axolotlSenderKeyDistributionMessage: { 0: 51 } },
    })).toBe(true);
  });

  it('só a chave do grupo, sem conteúdo', () => {
    expect(mensagemTecnica({ ...ctxInfo, senderKeyDistributionMessage: { groupId: G } })).toBe(true);
  });

  it('cabeçalho do álbum (as fotos chegam uma a uma)', () => {
    expect(mensagemTecnica({ albumMessage: { expectedImageCount: 3, expectedVideoCount: 0 }, ...ctxInfo })).toBe(true);
  });

  it('cópia HD da foto: pelo associationType (10) e só pelo pairedMediaType (4)', () => {
    const hd = { url: 'x', mimetype: 'image/jpeg', contextInfo: { pairedMediaType: 4 } };
    expect(mensagemTecnica({
      messageContextInfo: { messageAssociation: { associationType: 10, parentMessageKey: { id: 'PAI' } } },
      associatedChildMessage: { message: { imageMessage: hd } },
    })).toBe(true);
    expect(mensagemTecnica({ associatedChildMessage: { message: { imageMessage: hd } } })).toBe(true);
  });

  it('vídeo HD e vídeo da foto com movimento', () => {
    expect(mensagemTecnica({ associatedChildMessage: { message: { videoMessage: { contextInfo: { pairedMediaType: 2 } } } } })).toBe(true);
    expect(mensagemTecnica({ messageContextInfo: { messageAssociation: { associationType: 12 } }, associatedChildMessage: { message: { videoMessage: { contextInfo: { pairedMediaType: 0 } } } } })).toBe(true);
  });

  it('mensagem de verdade nunca é técnica (mesmo com a chave do grupo junto)', () => {
    expect(mensagemTecnica({ conversation: 'oi', senderKeyDistributionMessage: { groupId: G }, ...ctxInfo })).toBe(false);
    expect(mensagemTecnica({ imageMessage: { url: 'x', caption: 'foto' }, ...ctxInfo })).toBe(false);
    expect(mensagemTecnica({ conversation: '' })).toBe(false);
    expect(mensagemTecnica({})).toBe(false);
  });

  it('mídia filha que não é cópia (pairedMediaType 0, sem associação de cópia) aparece como mídia', () => {
    const filho = { associatedChildMessage: { message: { imageMessage: { url: 'x', mimetype: 'image/jpeg', caption: 'nova', contextInfo: { pairedMediaType: 0 } } } } };
    expect(mensagemTecnica(filho)).toBe(false);
    const out = new EvolutionProvider().parseWebhook({
      event: 'messages.upsert', instance: 'i',
      data: { key: { remoteJid: '5511999999999@s.whatsapp.net', fromMe: false, id: 'F1' }, pushName: 'B', messageTimestamp: 1758300000, message: filho },
    });
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0].type).toBe(MessageType.IMAGE);
    expect(out.messages[0].text).toBe('nova');
  });

  it('no webhook, o aviso técnico não vira mensagem', () => {
    const out = new EvolutionProvider().parseWebhook({
      event: 'messages.upsert', instance: 'i',
      data: { key: { remoteJid: G, fromMe: false, id: 'H1', participant: '84293179195642@lid' }, pushName: 'Vitória', messageTimestamp: 1758300000, message: { ...ctxInfo, messageHistoryNotice: {} } },
    });
    expect(out.messages).toHaveLength(0);
  });
});

describe('parseGroupParticipants (group-participants.update da Evolution 2.3)', () => {
  it('formato da Evolution: participants em jid + participantsData com o telefone', () => {
    const ev = parseGroupParticipants({
      id: G, author: '556299018720@s.whatsapp.net', action: 'add',
      participants: ['156547380420673@lid'],
      participantsData: [{ jid: '156547380420673@lid', phoneNumber: '556281234567@s.whatsapp.net', name: 'João' }],
    }, 'inst');
    expect(ev).toMatchObject({ groupJid: G, action: 'add', author: { jid: '556299018720@s.whatsapp.net', phone: '556299018720' } });
    expect(ev?.participants).toEqual([{ jid: '156547380420673@lid', phone: '556281234567', name: 'João' }]);
  });

  it('@lid sem telefone: os dígitos que a Evolution devolve NÃO viram telefone', () => {
    const ev = parseGroupParticipants({ id: G, action: 'remove', participants: ['156547380420673@lid'], participantsData: [{ jid: '156547380420673@lid', phoneNumber: '156547380420673' }] }, 'inst');
    expect(ev?.participants).toEqual([{ jid: '156547380420673@lid' }]);
    expect(ev?.author).toBeUndefined();
  });

  it('formato novo do Baileys: participante como objeto e autor em authorPn', () => {
    const ev = parseGroupParticipants({ id: G, author: '84293179195642@lid', authorPn: '556299018720@s.whatsapp.net', action: 'promote', participants: [{ id: '1@lid', phoneNumber: '556281234567@s.whatsapp.net' }] }, 'inst');
    expect(ev?.author).toEqual({ jid: '84293179195642@lid', phone: '556299018720' });
    expect(ev?.participants[0].phone).toBe('556281234567');
  });

  it('ignora o que não é grupo, ação desconhecida e lista vazia', () => {
    expect(parseGroupParticipants({ id: '5511@s.whatsapp.net', action: 'add', participants: ['a'] }, 'i')).toBeNull();
    expect(parseGroupParticipants({ id: G, action: 'modify', participants: ['a@lid'] }, 'i')).toBeNull();
    expect(parseGroupParticipants({ id: G, action: 'add', participants: [] }, 'i')).toBeNull();
  });

  it('parseWebhook entrega em groupEvents', () => {
    const out = new EvolutionProvider().parseWebhook({ event: 'group-participants.update', instance: 'inst', data: { id: G, action: 'remove', participants: ['556281234567@s.whatsapp.net'] } });
    expect(out.groupEvents).toHaveLength(1);
    expect(out.messages).toHaveLength(0);
  });
});

describe('filtro do webhook: entrou/saiu só do grupo liberado', () => {
  const ev = (id: string) => ({ event: 'group-participants.update', instance: 'i', data: { id, action: 'add', participants: ['x@lid'] } });
  it('passa no grupo liberado, morre nos outros e sem lista', () => {
    expect(hasGroupEvent(ev(G))).toBe(true);
    expect(stripGroupEvents(ev(G), new Set([G]))).toEqual(ev(G));
    expect(stripGroupEvents(ev('120363000000000002@g.us'), new Set([G]))).toBeNull();
    expect(stripGroupEvents(ev(G))).toBeNull();
  });
});

describe('texto da linha', () => {
  it('adicionou, removeu, entrou, saiu', () => {
    expect(textoDoEvento('add', 'Vitória', ['João'])).toBe('Vitória adicionou João');
    expect(textoDoEvento('remove', 'Vitória', ['João', 'Maria'])).toBe('Vitória removeu João e Maria');
    expect(textoDoEvento('join', undefined, ['João'])).toBe('João entrou no grupo');
    expect(textoDoEvento('leave', undefined, ['João', 'Ana'])).toBe('João e Ana saíram do grupo');
    expect(textoDoEvento('promote', 'Vitória', ['João'])).toBe('Vitória tornou João admin');
    expect(textoDoEvento('demote', undefined, ['João'])).toBe('João não é mais admin');
  });

  it('quem adiciona/remove a si mesmo entrou/saiu; sem autor também', () => {
    expect(acaoDoEvento('add', 'João', ['João'])).toBe('join');
    expect(acaoDoEvento('add', undefined, ['João'])).toBe('join');
    expect(acaoDoEvento('add', 'Vitória', ['João'])).toBe('add');
    expect(acaoDoEvento('remove', 'João', ['João'])).toBe('leave');
    expect(acaoDoEvento('remove', 'Vitória', ['João'])).toBe('remove');
    expect(acaoDoEvento('promote', undefined, ['João'])).toBe('promote');
  });

  it('lista de nomes e telefone sem nome', () => {
    expect(listaDeNomes(['A', 'B', 'C', 'D', 'E'])).toBe('A, B e mais 3');
    expect(listaDeNomes([])).toBe('um participante');
    expect(telefoneLegivel('5562999018720')).toBe('+55 62 99901-8720');
    expect(telefoneLegivel('14155550123')).toBe('+14155550123');
    expect(telefoneLegivel(undefined)).toBeUndefined();
  });

  it('chave igual para o mesmo evento no mesmo minuto, diferente em outro grupo', () => {
    const at = new Date('2026-11-29T12:00:10Z');
    expect(chaveDoEvento(G, 'add', ['b@lid', 'a@lid'], at)).toBe(chaveDoEvento(G, 'add', ['a@lid', 'b@lid'], new Date('2026-11-29T12:00:50Z')));
    expect(chaveDoEvento(G, 'add', ['a@lid'], at)).not.toBe(chaveDoEvento('120363000000000002@g.us', 'add', ['a@lid'], at));
  });
});
