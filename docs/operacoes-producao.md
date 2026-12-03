# Registro de alterações manuais no banco de produção

Cada alteração feita fora do sistema fica aqui ([33](33-operacao-segura-producao.md)). O
`scripts/prod/write.sh --apply` acrescenta a entrada sozinho; commitar junto com a correção que
evita repetir.

## 2026-10-26 15:00 — 18 mensagens de atendentes presas (antes do write.sh)

- quem: Tiago Lima (comando preparado pelo Claude) · linhas: 18 · SQL colado no terminal
- causa: Redis do BullMQ bateu os 512 MB (cache da Evolution no mesmo Redis) e recusou gravar os
  jobs; as mensagens ficaram `pending` sem job desde 8h20–8h25 (e 14h05, Drogarber)
- correção que evita repetir: varredura `outbound-sweep` ([envio.md](envio.md#mensagem-sem-job)) e
  `maxmemory 2gb`; definitivo: Redis próprio da Evolution ([24](24-auditoria-evolution.md))

```sql
update messages
set status = 'failed', error = 'Não enviada: fila indisponível no momento do envio. Reenvie a mensagem.'
where status = 'pending' and id in ( /* 18 ids */ );
```

## 2026-11-06 10:10 — parceiros Thays duplicados

- quem: Tiago Lima · linhas: 16 · arquivo: `/private/tmp/claude-501/-Users-tiagolima-Projetos-atendo/47117862-7f6c-4ca6-9392-f6cfcd278440/scratchpad/limpar-parceiros-thays.sql`

```sql
-- 16 parceiros "Thays" duplicados (06/11): cada tentativa de cadastro criou um parceiro antes de recusar o login.
-- Fica o mais antigo (b0b21de7-…). Só apaga quem não tem login, cliente, comissão nem pagamento.
DELETE FROM partners p
WHERE lower(p.email) = 'tatasousafarias@gmail.com'
  AND p.id <> 'b0b21de7-34a1-4deb-b639-8c169e366941'
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u."partnerId" = p.id)
  AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t."partnerId" = p.id)
  AND NOT EXISTS (SELECT 1 FROM partner_commissions c WHERE c."partnerId" = p.id)
  AND NOT EXISTS (SELECT 1 FROM partner_payouts y WHERE y."partnerId" = p.id);
```

## 2026-11-07 12:54 — Marttins: fim do aquecimento reaberto pela queda de 07/11

- quem: Tiago Lima · linhas: 1 · arquivo: `scripts/prod/ops/2026-11-07-marttins-fim-aquecimento.sql`

```sql
-- Drogaria Marttins (Cel 0192): encerra o aquecimento reaberto pela queda de 07/11 08:22.
-- sessionStartedAt 8 dias atrás => warmupPhase() devolve null (passa das 168 h).
UPDATE whatsapp_numbers SET "sessionStartedAt" = now() - interval '8 days' WHERE id = '5d37b8ad-11f7-4654-9598-a8ad5fb0fe8f';
```

## 2026-12-02 13:48 — Vida Urbana: fluxos desativados ainda rodando

- quem: Tiago Lima · linhas: 8 · arquivo: `scripts/prod/ops/2026-12-02-vidaurbana-encerrar-runs.sql`

```sql
-- ID Vida Urbana: encerra os fluxos que ficaram rodando depois de o cliente desativar tudo
-- (F2 Menu + Atendimento com IA). Desativar o fluxo não encerra quem já está dentro dele.
UPDATE flow_runs SET status = 'stopped', "endedAt" = now(), error = 'fluxo desativado (encerrado manualmente)', "pausedFrom" = NULL
WHERE "tenantId" = '267a00b8-5d8c-439b-9903-f1c96c1080d8' AND status IN ('running', 'waiting', 'paused');
```

## 2026-12-03 20:33 — Junção Extra Popular (matriz) + Farmácia Mega Popular (filial)

- quem: Tiago Lima · roteiro: `scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sql` · backup: `~/backups/antes-juntar-extra-mega-20261203-1956.dump` no servidor
