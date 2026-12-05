-- 05/12/2026: Pix avulso de 26/11 da Drog. Popular que ficou em aberto depois do "Recebi" (era ele que
-- fazia o job marcar atraso e suspender de novo). Excluir também no painel do Asaas. Esperado: 1 linha.
UPDATE invoices SET status = 'void'
WHERE "externalId" = 'pay_0_ddxa9nr0biov8g' AND status = 'open';
