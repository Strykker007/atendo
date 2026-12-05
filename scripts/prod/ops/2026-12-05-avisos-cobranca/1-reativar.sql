-- 05/12/2026 (docs/05#pausar-avisos-de-cobrança): Drog. Popular (suspensa, período já até 27/12 pelo
-- "Recebi") e Panobianco (em atraso, período até 17/12) pagaram e continuavam com aviso/bloqueio.
-- Esperado: 2 linhas.
UPDATE subscriptions s SET status = 'active', "graceUntil" = NULL
FROM tenants t
WHERE t.id = s."tenantId" AND t.name IN ('Drog. Popular', 'Panobianco') AND s.status IN ('past_due', 'suspended') AND s.gateway IS NULL;
