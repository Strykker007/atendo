-- par do arquivo anterior (rodar depois dele): tira a marca de "fluxo em andamento" das
-- conversas cujo fluxo já terminou
UPDATE conversations c SET "activeFlowRunId" = NULL
WHERE c."tenantId" = '267a00b8-5d8c-439b-9903-f1c96c1080d8' AND c."activeFlowRunId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = c."activeFlowRunId" AND r.status IN ('running', 'waiting', 'paused'));
