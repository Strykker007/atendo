'use client';
import { useEffect, useMemo, useRef } from 'react';
import type { GroupMember } from '@atendo/shared';
import { useGroupMembers } from '@/lib/hooks';
import { useMention, type FonteDeMencao } from './MentionSuggest';

const usuario = (jid: string) => jid.replace(/@.*$/, '');

/**
 * @ no campo da mensagem em conversa de grupo, como no WhatsApp (docs/grupos.md#mencionar-pelo-painel):
 * digitar "@" lista quem está no grupo; escolher insere "@Nome" no texto. No envio, `preparar`
 * troca cada "@Nome" escolhido por "@<número>" e devolve os jids em `mentions` — é assim que o
 * WhatsApp entende a menção (o celular de quem lê mostra o nome, em azul, e notifica a pessoa).
 * Fora de grupo, nada aparece.
 */
export function useGroupMention({ ativo, conversationId, texto, setTexto, ref }: {
  ativo: boolean;
  conversationId: string | null;
  texto: string;
  setTexto: (v: string) => void;
  ref: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const membros = useGroupMembers(conversationId, ativo).data;
  // "@Nome" inserido → jid. Só o que foi escolhido na lista vira menção (digitar "@Ana" à mão não marca)
  const escolhidos = useRef(new Map<string, string>());
  useEffect(() => { escolhidos.current.clear(); }, [conversationId]);

  const fonte = useMemo<FonteDeMencao>(() => {
    const lista = ativo ? membros ?? [] : [];
    const repetido = (m: GroupMember) => lista.filter((x) => x.name === m.name).length > 1;
    return {
      titulo: 'Mencionar no grupo',
      opcoes: lista.map((m) => ({
        id: m.jid,
        nome: m.name,
        // nome repetido no grupo: o final do número desempata, senão a troca no envio confundiria os dois
        inserir: repetido(m) ? `${m.name} ${usuario(m.jid).slice(-4)}` : m.name,
        detalhe: m.admin ? 'admin' : undefined,
      })),
      onEscolher: (o) => escolhidos.current.set(`@${o.inserir}`, o.id),
    };
  }, [ativo, membros]);

  const mencao = useMention(texto, setTexto, ref, fonte);

  /** Texto pronto para o WhatsApp + jids marcados. Os mais longos primeiro: "@Ana Maria" antes de "@Ana". */
  function preparar(t: string): { text: string; mentions: string[] } {
    let text = t;
    const mentions: string[] = [];
    for (const [rotulo, jid] of [...escolhidos.current].sort((a, b) => b[0].length - a[0].length)) {
      if (!text.includes(rotulo)) continue;
      text = text.split(rotulo).join(`@${usuario(jid)}`);
      mentions.push(jid);
    }
    return { text, mentions };
  }

  return { ...mencao, preparar, limpar: () => escolhidos.current.clear() };
}

/**
 * "@5534991234567"/"@193716698529990" → "@Nome" na bolha, quando o número é de alguém do grupo.
 * O WhatsApp manda a menção assim (o celular troca pelo nome); sem isto o painel mostrava o número.
 */
export function nomearMencoes(texto: string, membros: GroupMember[] | undefined): string {
  if (!membros?.length || !texto.includes('@')) return texto;
  const porNumero = new Map<string, string>();
  for (const m of membros) {
    porNumero.set(usuario(m.jid), m.name);
    if (m.phone) porNumero.set(m.phone, m.name);
  }
  return texto.replace(/@(\d{5,20})\b/g, (tudo, n: string) => (porNumero.has(n) ? `@${porNumero.get(n)}` : tudo));
}
