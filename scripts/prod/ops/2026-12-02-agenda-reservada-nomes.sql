-- Desfaz nomes de contato que vieram da agenda de número RESERVADO (ex.: celular pessoal do dono)
-- e vazaram para a conta inteira (docs/04-providers-whatsapp.md, "número reservado não nomeia contato").
-- Alvo: contato com nameSource='agenda' cujo nome atual só existe na agenda de número reservado.
-- Novo nome, nesta ordem: agenda de número NÃO reservado; senão o último pushName recebido
-- (vira 'whatsapp'); senão fica sem nome (o painel mostra o telefone).
-- Prévia em 02/12/2026: 125 contatos, todos do ID Vida Urbana (94 por outra agenda, 30 pelo perfil, 1 sem nome).
BEGIN;

CREATE TEMP TABLE _fix ON COMMIT DROP AS
WITH alvo AS (
  SELECT c.id, c."tenantId", c.phone, c.name
  FROM contacts c
  WHERE c."nameSource" = 'agenda' AND NOT c."isGroup"
    AND EXISTS (SELECT 1 FROM phonebook_entries p JOIN whatsapp_numbers n ON n.id = p."numberId"
                WHERE p."tenantId" = c."tenantId" AND p.phone = c.phone AND n.reserved AND p.name = c.name)
    AND NOT EXISTS (SELECT 1 FROM phonebook_entries p JOIN whatsapp_numbers n ON n.id = p."numberId"
                WHERE p."tenantId" = c."tenantId" AND p.phone = c.phone AND NOT n.reserved AND p.name = c.name)
)
SELECT a.id, a.name AS antes,
  (SELECT p.name FROM phonebook_entries p JOIN whatsapp_numbers n ON n.id = p."numberId"
    WHERE p."tenantId" = a."tenantId" AND p.phone = a.phone AND NOT n.reserved ORDER BY p."updatedAt" DESC LIMIT 1) AS agenda,
  (SELECT m.raw->>'pushName' FROM messages m JOIN conversations cv ON cv.id = m."conversationId"
    WHERE cv."contactId" = a.id AND m.direction = 'in' AND coalesce(m.raw->>'pushName', '') <> ''
    ORDER BY m."createdAt" DESC LIMIT 1) AS perfil
FROM alvo a;

-- conferência: o que muda (antes → depois)
SELECT antes, coalesce(agenda, perfil, '(sem nome)') AS depois FROM _fix ORDER BY 1;

UPDATE contacts c SET
  name = coalesce(f.agenda, f.perfil),
  "nameSource" = CASE WHEN f.agenda IS NOT NULL THEN 'agenda' ELSE 'whatsapp' END::"ContactNameSource"
FROM _fix f WHERE c.id = f.id;

SELECT count(*) AS corrigidos FROM _fix;
COMMIT;
