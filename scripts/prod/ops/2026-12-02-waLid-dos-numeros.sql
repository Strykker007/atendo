-- Menções em grupo (docs/grupos.md#menções): aprende o @lid de cada número a partir das mensagens
-- de grupo digitadas no celular nos últimos 30 dias (key.participant). Daqui em diante a entrada
-- aprende sozinha; isto só adianta para os números que já têm esse histórico.
-- Rodar DEPOIS do deploy que cria a coluna (migration 20270303000000_group_mentions). Leva ~30 s.
UPDATE whatsapp_numbers n SET "waLid" = x.lid
FROM (
  SELECT DISTINCT ON (m."numberId") m."numberId" AS nid,
         split_part(split_part(m.raw->'key'->>'participant', '@', 1), ':', 1) || '@lid' AS lid
  FROM messages m
  WHERE m.direction = 'out' AND m."createdAt" > now() - interval '30 days'
    AND m.raw->'key'->>'fromMe' = 'true' AND m.raw->'key'->>'participant' LIKE '%@lid'
  ORDER BY m."numberId", m."createdAt" DESC
) x
WHERE n.id = x.nid AND n."waLid" IS NULL;
