/**
 * Cliente simulado — SÓ banco local (docs/ia-vendas.md#simular-uma-venda). Você digita aqui como se
 * fosse o CLIENTE; a mensagem entra pelo mesmo caminho de um webhook da Evolution (fila `wa-inbound`)
 * num número da conta de demonstração `demo-loja`. Você responde como VENDEDOR no painel
 * (localhost, login carla@demo-loja.local / demo12345). A IA de vendas classifica de verdade.
 *
 * Os números da demo-loja não existem na Evolution: fora de produção a API simula o envio deles
 * (demoSandbox em evolution.provider.ts) — a resposta aparece como enviada e NÃO sai para ninguém. O cliente tem DDD 00 (número impossível).
 *
 *   cd apps/api && npx tsx scripts/cliente-simulado.ts            # cliente novo, Loja Centro
 *   cd apps/api && npx tsx scripts/cliente-simulado.ts --loja 1   # Loja Shopping
 *
 * Comandos no terminal: /novo (outro cliente), /sair (ou Ctrl+C). Enquanto aberto, a checagem de saúde
 * dos números fica pausada no Redis local (senão a demo vira "desconectada" e o painel trava a resposta).
 * Precisa da API local rodando (é ela que processa a fila) e da migration da IA de vendas aplicada.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import * as readline from 'node:readline';
import { PrismaClient, type Prisma } from '@prisma/client';
import { Queue } from 'bullmq';

const url = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1|postgres)(:\d+)?\//.test(url)) {
  console.error('Recusado: DATABASE_URL não é local.');
  process.exit(1);
}
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

const NOMES = ['Ana Teste', 'Bruno Simulado', 'Carla Fictícia', 'Diego Exemplo', 'Elisa Demo', 'Fábio Teste'];
const novoCliente = () => ({
  // DDD 00: número impossível — nada chega a uma pessoa real
  phone: `5500${Math.floor(900000000 + Math.random() * 99999999)}`,
  name: NOMES[Math.floor(Math.random() * NOMES.length)],
});

async function main() {
  const prisma = new PrismaClient();
  const loja = Number(process.argv[process.argv.indexOf('--loja') + 1]) || 0;
  const tenant = await prisma.tenant.findUnique({ where: { slug: 'demo-loja' }, select: { id: true } });
  if (!tenant) throw new Error('Conta demo-loja não existe. Crie com: npx tsx scripts/demo-loja.ts criar');
  const numeros = await prisma.whatsAppNumber.findMany({ where: { tenantId: tenant.id, provider: 'evolution' }, orderBy: { label: 'asc' }, select: { label: true, externalId: true } });
  const numero = numeros[loja] ?? numeros[0];
  if (!numero?.externalId) throw new Error('A demo-loja não tem número.');

  // IA de vendas ligada na personalização do plano da demo (só local)
  const ov = await prisma.planOverride.findUnique({ where: { tenantId: tenant.id } });
  if (ov) {
    const limits = (ov.limits ?? {}) as { features?: string[]; includedSalesAnalysesMonth?: number };
    // recurso ligado e cota de análises (sem cota, a análise automática pausa — docs/ia-vendas.md#cota-e-saldo)
    if (!limits.features?.includes('sales_ai') || !limits.includedSalesAnalysesMonth) {
      await prisma.planOverride.update({ where: { tenantId: tenant.id }, data: { limits: { ...limits, features: [...new Set([...(limits.features ?? []), 'sales_ai'])], includedSalesAnalysesMonth: 5000 } as Prisma.InputJsonValue } });
      console.log('IA de vendas ligada na demo-loja (5000 análises/mês).');
    }
  }

  // a checagem de saúde (a cada 5 min) pergunta à Evolution, não acha a sessão da demo e marca
  // "desconectado" — e o painel trava a resposta. Enquanto o simulador roda, os números da demo
  // ficam "conectados" (o envio continua sem sair: a sessão não existe na Evolution)
  // ficam "conectados" e a checagem fica pausada no Redis local (a API recria ao subir; o /sair repõe)
  const conectar = () => prisma.whatsAppNumber.updateMany({ where: { tenantId: tenant.id, status: { not: 'connected' } }, data: { status: 'connected' } }).catch(() => undefined);
  await conectar();
  const manter = setInterval(conectar, 30_000);
  const saude = new Queue('wa-health', { connection: { url: redisUrl } });
  await saude.removeJobScheduler('numbers-health');
  const reporSaude = () => saude.upsertJobScheduler('numbers-health', { every: 5 * 60_000 }, { name: 'check' });

  const fila = new Queue('wa-inbound', { connection: { url: redisUrl } });
  let cliente = novoCliente();
  console.log(`\nLoja: ${numero.label}. Você é o cliente ${cliente.name} (+${cliente.phone}).`);
  console.log('Responda como vendedor no painel (carla@demo-loja.local / demo12345). /novo = outro cliente, /sair = sair.\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => rl.close()); // Ctrl+C sai como o /sair (repõe a checagem de saúde)
  rl.setPrompt(`${cliente.name}> `);
  rl.prompt();
  // linha a linha (também com texto colado ou vindo de arquivo)
  for await (const linha of rl) {
    const texto = linha.trim();
    if (texto === '/sair') break;
    if (texto === '/novo') {
      cliente = novoCliente();
      console.log(`Novo cliente: ${cliente.name} (+${cliente.phone})`);
      rl.setPrompt(`${cliente.name}> `);
    }
    if (!texto || texto === '/novo') { rl.prompt(); continue; }
    // mesmo formato do webhook messages.upsert da Evolution
    await fila.add('evolution', {
      provider: 'evolution',
      receivedAt: Date.now(),
      body: {
        event: 'messages.upsert',
        instance: numero.externalId,
        data: {
          key: { remoteJid: `${cliente.phone}@s.whatsapp.net`, fromMe: false, id: `SIM${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}` },
          pushName: cliente.name,
          message: { conversation: texto },
          messageType: 'conversation',
          messageTimestamp: Math.floor(Date.now() / 1000),
        },
      },
    }, { removeOnComplete: 1000, removeOnFail: 5000, attempts: 3, backoff: { type: 'fixed', delay: 1000 } });
    rl.prompt();
  }
  clearInterval(manter);
  rl.close();
  await reporSaude();
  await saude.close();
  await fila.close();
  await prisma.$disconnect();
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
