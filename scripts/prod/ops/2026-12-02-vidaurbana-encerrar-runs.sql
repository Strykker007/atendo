-- ID Vida Urbana: encerra os fluxos que ficaram rodando depois de o cliente desativar tudo
-- (F2 Menu + Atendimento com IA). Desativar o fluxo não encerra quem já está dentro dele.
UPDATE flow_runs SET status = 'stopped', "endedAt" = now(), error = 'fluxo desativado (encerrado manualmente)', "pausedFrom" = NULL
WHERE "tenantId" = '267a00b8-5d8c-439b-9903-f1c96c1080d8' AND status IN ('running', 'waiting', 'paused');
