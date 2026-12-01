import { PIX_KEY_TYPE_LABEL, type PixKeyType, type MessageContent, type PixPayment } from '@atendo/shared';


/**
 * Mensagem de uma chave Pix: o texto é o que fica no histórico e o que sai onde não há cartão
 * (Meta); `content` desenha o cartão no chat; `pix` vai para o adapter montar o botão nativo.
 */
export function pixMessage(k: { title: string; keyType: string; key: string; holderName: string }): { text: string; content: MessageContent; pix: PixPayment } {
  const keyType = k.keyType as PixKeyType;
  const tipo = PIX_KEY_TYPE_LABEL[keyType] ?? k.keyType;
  return {
    // chave sozinha na última linha: sem o cartão, é o que o contato segura para copiar
    text: `*${k.title}*\nTipo: ${tipo}\nChave Pix:\n${k.key}`,
    content: { kind: 'buttons', footer: k.holderName, buttons: [{ kind: 'copy', title: 'Copiar chave Pix', value: k.key }] },
    pix: { holderName: k.holderName, keyType, key: k.key },
  };
}
