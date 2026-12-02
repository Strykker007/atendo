import { phoneVariants } from './phone-variants';

/**
 * A mensagem de grupo menciona o número da conversa? (docs/grupos.md#menções)
 *
 * A menção chega como `<telefone>@s.whatsapp.net` (grupo antigo) ou como `…@lid` (o WhatsApp está
 * migrando todo mundo para o LID). Telefone confere com e sem o nono dígito; LID só bate se o
 * número já tiver o dele guardado (`waLid`, aprendido em mensagem digitada no celular).
 */
export function mencionaONumero(mentions: string[] | undefined, number: { phone: string; waLid: string | null }): boolean {
  if (!mentions?.length) return false;
  const telefones = new Set(phoneVariants(number.phone));
  return mentions.some((j) => {
    if (j.endsWith('@lid')) return !!number.waLid && j.split(':')[0].replace(/@.*$/, '') === number.waLid.replace(/@.*$/, '');
    const d = j.replace(/@.*$/, '').split(':')[0];
    return telefones.has(d);
  });
}
