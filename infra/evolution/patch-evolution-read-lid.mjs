// "Marcar como lida" para chats @lid (Evolution 2.3.7). Ver docs/04-providers-whatsapp.md#leitura.
//
// `markMessageAsRead` só aceita key de grupo (`isJidGroup`) ou de telefone (`isPnUser`) e DESCARTA
// em silêncio o resto — devolve "success" sem mandar nada. Com a migração do WhatsApp para @lid,
// ~99% das mensagens 1:1 chegam (e ficam gravadas) com `remoteJid` = `…@lid` (medido em 09/12/2026:
// 27 mil @lid contra 313 @s.whatsapp.net num dia). Resultado: responder ou abrir a conversa no
// painel nunca marcava nada como lido — o celular do cliente seguia com as não lidas.
//
// O patch: aceita também `…@lid`. O Baileys (`readMessages` → `sendReceipts`) manda o recibo para o
// jid que vier, @lid incluso — é o mesmo caminho do recibo automático de entrega.
//
// Os nomes minificados mudam entre main.js e main.mjs: casados por regex. Falha o build se não achar.
// EVOLUTION_DIST troca o diretório (testes fora da imagem).
import { readFileSync, writeFileSync } from 'node:fs';

const DIST = process.env.EVOLUTION_DIST ?? '/evolution/dist';
const MARK = '/*atendo-read-lid*/';

// main.js:  e.readMessages.forEach(o=>{((0,R.isJidGroup)(o.remoteJid)||(0,R.isPnUser)(o.remoteJid))&&t.push(
// main.mjs: e.readMessages.forEach(o=>{(_e(o.remoteJid)||dc(o.remoteJid))&&t.push(
const COND = /(\.readMessages\.forEach\(([\w$]+)=>\{\()((?:\(0,[\w$.]+\)|[\w$]+)\(\2\.remoteJid\)\|\|(?:\(0,[\w$.]+\)|[\w$]+)\(\2\.remoteJid\))(\)&&[\w$]+\.push\()/g;

for (const file of [`${DIST}/main.js`, `${DIST}/main.mjs`]) {
  const src = readFileSync(file, 'utf8');
  if (src.includes(MARK)) { console.log(`patch read-lid: já aplicado em ${file}`); continue; }
  const hits = [...src.matchAll(COND)];
  if (hits.length !== 1) {
    console.error(`patch read-lid: condição do markMessageAsRead ${hits.length}x em ${file} (esperado 1) — revisar o patch para esta versão`);
    process.exit(1);
  }
  const patched = src.replace(COND, (_m, head, v, cond, tail) => `${head}${MARK}${cond}||/@lid$/.test(${v}.remoteJid ?? "")${tail}`);
  writeFileSync(file, patched);
  console.log(`patch read-lid: aplicado em ${file}`);
}
