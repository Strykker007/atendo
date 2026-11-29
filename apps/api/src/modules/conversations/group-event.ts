import type { GroupEventAction } from '@atendo/shared';

/**
 * Linha de aviso do grupo (docs/grupos.md#avisos-do-grupo), no texto do WhatsApp:
 * "Vitória adicionou João", "Maria saiu", "Pedro entrou usando o link". Puro e testado.
 */

/** Ação do WhatsApp → o que mostrar. Quem se adiciona entrou; quem se remove saiu. */
export function acaoDoEvento(action: 'add' | 'remove' | 'promote' | 'demote', autor: string | undefined, alvos: string[]): GroupEventAction {
  const proprio = !!autor && alvos.length === 1 && alvos[0] === autor;
  if (action === 'add') return !autor || proprio ? 'join' : 'add';
  if (action === 'remove') return !autor || proprio ? 'leave' : 'remove';
  return action;
}

/** "João", "João e Maria", "João, Maria e mais 3". */
export function listaDeNomes(nomes: string[]): string {
  const n = nomes.filter(Boolean);
  if (n.length <= 1) return n[0] ?? 'um participante';
  if (n.length === 2) return `${n[0]} e ${n[1]}`;
  if (n.length === 3) return `${n[0]}, ${n[1]} e ${n[2]}`;
  return `${n[0]}, ${n[1]} e mais ${n.length - 2}`;
}

export function textoDoEvento(acao: GroupEventAction, autor: string | undefined, alvos: string[]): string {
  const quem = autor ?? 'Alguém';
  const eles = listaDeNomes(alvos);
  switch (acao) {
    case 'add': return `${quem} adicionou ${eles}`;
    case 'remove': return `${quem} removeu ${eles}`;
    case 'join': return `${eles} ${alvos.length > 1 ? 'entraram' : 'entrou'} no grupo`;
    case 'leave': return `${eles} ${alvos.length > 1 ? 'saíram' : 'saiu'} do grupo`;
    case 'promote': return autor ? `${quem} tornou ${eles} admin` : `${eles} ${alvos.length > 1 ? 'agora são admins' : 'agora é admin'}`;
    case 'demote': return autor ? `${quem} removeu ${eles} como admin` : `${eles} ${alvos.length > 1 ? 'não são mais admins' : 'não é mais admin'}`;
  }
}

/**
 * Telefone sem nome conhecido: "+55 62 99901-8720", como o WhatsApp mostra quem não está na
 * agenda. Sem telefone (só @lid): "um participante".
 */
export function telefoneLegivel(phone: string | undefined): string | undefined {
  if (!phone) return undefined;
  const d = phone.replace(/\D/g, '');
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${d}`;
}

/**
 * Chave única da linha (`externalId`, único por número): o mesmo evento reenviado pela Evolution ou
 * pela fila não vira duas linhas. O WhatsApp não dá id ao evento: vale grupo + ação + quem + minuto.
 */
export function chaveDoEvento(groupJid: string, action: string, jids: string[], at: Date): string {
  const minuto = Math.floor(at.getTime() / 60_000);
  const grupo = groupJid.replace(/@.*$/, '');
  return `group:${grupo}:${action}:${[...jids].sort().join(',')}:${minuto}`.slice(0, 250);
}
