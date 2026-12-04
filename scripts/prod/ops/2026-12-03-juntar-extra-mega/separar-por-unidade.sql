-- Separar por unidade o que cada farmácia tinha antes da junção Extra + Mega
-- (docs/empresas.md#o-que-é-de-cada-unidade): pastas de respostas rápidas, fluxos, chaves Pix e boas-vindas.
-- Gestão continua junta; cada loja só vê o que era dela (+ o que for marcado "todas as unidades").
--
-- Rodar DEPOIS do deploy com as migrations 20270306000000_quick_reply_folder_company,
-- 20270307000000_flow_company e 20270308000000_welcome_by_company. Origem de cada linha conferida no backup
-- antes-juntar-extra-mega-20261203-1956.dump. Idempotente. Rodar por ./separar.sh (simula; --apply grava).
\set ON_ERROR_STOP 1
BEGIN;

\set extra '13d6a6f0-f167-411b-a73e-f2a12e34a3d1'
\set mega  'e006ec0e-b9ae-4aee-92a1-27ad88a202d3'
\set tenant 'f2a85acb-ec1d-4277-bb42-a31bdda56595'

-- ---------- pastas de respostas rápidas ----------
UPDATE quick_reply_folders SET "companyId" = :'mega' WHERE "tenantId" = :'tenant' AND id IN (
  'd2c338cc-9ed5-40bb-bfc7-25f66bfae7a5',  -- PREÇOS DE PRODUTOS
  'f2bebaec-a6ea-4f6a-b012-9f7b91b21376',  -- Respostas Rápidas (Clique Aqui)  (Pix Ana Paula)
  '0c20677b-aa80-4d90-ad8b-ac44df939d04',  -- HELIK ("Mega Farma")
  'a6f2ba6c-1944-425d-95e4-e11e5a524e6d',  -- MANIPULADOS
  '5d1502cc-7d50-43f8-973e-7dccb27d9ca3'); -- INDICAÇÕES (Mega)
UPDATE quick_reply_folders SET "companyId" = :'extra' WHERE "tenantId" = :'tenant' AND id IN (
  '5e749cf4-b07a-467c-98df-852f8d25057d',  -- Atendimento (Pix CNPJ JE, "Extra Popular agradece")
  'e1d38c5d-8249-4e1e-b8c4-fd4d1bef2d33',  -- INDICAÇÕES
  '04cb0e26-4f54-47aa-927e-b791f8b8dfcb',  -- oferta do dia
  '3b3bc940-176e-4b62-8084-9b8e8660339e'); -- OFERTAS kit

-- ---------- fluxos ----------
UPDATE flows SET "companyId" = :'mega' WHERE "tenantId" = :'tenant' AND id IN (
  'c4712e06-73c2-4329-a937-21e573f67033',  -- 🔄 TENTANDO CONTATO IA (Mega)
  '97bdf585-9468-4edf-8201-3d75d78e5c3a',  -- 🟡 🔥 CATÁLOGO SUPLEMENTAÇÃO
  '824e943e-732c-42ca-baeb-9a7e98c04831',  -- 🤖 OFERTAR PRODUTOS (Mega)
  '7423d1de-755a-4905-af58-54cc38d8570c',  -- Boas Vindas (Mega)
  '347e15a5-9dc7-4edc-b678-83e71de7c58d',  -- Fechado
  '9e08e320-c311-4bb4-a39f-0f6bad8cb749',  -- 🟡 🔥 CATÁLOGO PERFUMARIA (Mega)
  '6971b6c4-3ee2-467a-9a61-3d4ccb1935e0',  -- ✅ COMPROU - AGRADECER
  '812d4857-f9c7-4001-b859-17dfea225c2c',  -- Boas Vindas - Entregas após 08:30 (Mega)
  '853f46ee-49ae-4ab4-8371-a7fb4e3ae71c',  -- Boas Vindas - Entregas Encerradas (Mega)
  '0db4aad7-b3b8-4bd0-a13d-f40a95acbd8b',  -- 🟡 🍼 CATÁLOGO DE FRALDAS (Mega)
  'a37db76c-43fc-4fde-9e69-5855577a0d97'); -- ❌ NÃO COMPROU - ENCERRAR
UPDATE flows SET "companyId" = :'extra' WHERE "tenantId" = :'tenant' AND id IN (
  '1f2769f9-0911-4777-932d-f8d487134143',  -- 🤖 OFERTAR PRODUTOS
  '17cdbbed-9539-4f0f-a188-e62b081d1d48',  -- Boas Vindas
  '848e8717-333a-4038-b4c6-00973bf8f565',  -- Boas Vindas - Entregas Encerradas
  '92f428a3-1544-4836-89b9-321f0a04cb44',  -- Boas Vindas - Entregas após 08:30
  '2becc052-86cf-47d4-9a94-c9c092ccdddf',  -- Loja Fechada
  '7a03e929-71f5-4613-acaa-32433360874b',  -- 🔄 TENTANDO CONTATO IA
  '560f4c5e-86cd-4ba2-bfad-da9a6e7a2ceb',  -- 🟡 🍼 CATÁLOGO DE FRALDAS
  '6dcb48fa-dbb7-4d6b-98db-78345d24c1ad'); -- 🟡 🔥 CATÁLOGO PERFUMARIA

-- ---------- chaves Pix (a Extra não tinha nenhuma) ----------
UPDATE pix_keys SET "companyId" = :'mega' WHERE "tenantId" = :'tenant' AND id = '9f9654fa-93ca-4855-af4f-8ec936b3bb8c'; -- Pix empresa

-- ---------- boas-vindas (como eram: Mega ligada com a mensagem dela, Extra desligada) ----------
-- a da Extra fica marcada como da Extra; a da Mega vem do cliente antigo (que guardou as
-- configurações), marcada como da Mega. Idempotente: não duplica se já estiver lá.
UPDATE tenant_settings t SET "welcomeMessages" = (
    SELECT coalesce(jsonb_agg(CASE WHEN w->>'companyId' IS NULL THEN w || jsonb_build_object('companyId', :'extra') ELSE w END), '[]'::jsonb)
      FROM jsonb_array_elements(t."welcomeMessages") w)
  WHERE t."tenantId" = :'tenant';
UPDATE tenant_settings t SET "welcomeMessages" = t."welcomeMessages" || (
    SELECT coalesce(jsonb_agg(w || jsonb_build_object('companyId', :'mega')), '[]'::jsonb)
      FROM tenant_settings m, jsonb_array_elements(m."welcomeMessages") w
     WHERE m."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa'
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."welcomeMessages") x WHERE x->>'id' = w->>'id'))
  WHERE t."tenantId" = :'tenant';
UPDATE tenant_settings SET "welcomeByCompany" = jsonb_build_object(:'extra', false, :'mega', true)
  WHERE "tenantId" = :'tenant';

-- ---------- nomes como eram antes ----------
-- o sufixo " (Mega)" só existia para não confundir com o da Extra na mesma lista; separado por
-- unidade, cada loja volta a ver o nome original (o admin distingue pela etiqueta da unidade)
UPDATE flows SET name = left(name, length(name) - length(' (Mega)'))
 WHERE "tenantId" = :'tenant' AND "companyId" = :'mega' AND name LIKE '% (Mega)';
UPDATE quick_reply_folders SET name = left(name, length(name) - length(' (Mega)'))
 WHERE "tenantId" = :'tenant' AND "companyId" = :'mega' AND name LIKE '% (Mega)';

-- ---------- conferência ----------
-- esperado: pastas Mega 5 / Extra 4; fluxos Mega 11 / Extra 8; Pix Mega 1; nada "todas";
-- boas-vindas: Extra 1 (desligada) e Mega 1 (ligada)
SELECT t, coalesce(c.name, '(todas as unidades)') AS unidade, n
  FROM (SELECT 'pastas' t, "companyId", count(*) n FROM quick_reply_folders WHERE "tenantId" = :'tenant' GROUP BY 1, 2
        UNION ALL SELECT 'fluxos', "companyId", count(*) FROM flows WHERE "tenantId" = :'tenant' GROUP BY 1, 2
        UNION ALL SELECT 'pix', "companyId", count(*) FROM pix_keys WHERE "tenantId" = :'tenant' GROUP BY 1, 2) x
  LEFT JOIN companies c ON c.id = x."companyId"
 ORDER BY 1, 2;
SELECT 'boas-vindas' t, coalesce(c.name, '(todas)') unidade, (s."welcomeByCompany"->>(w->>'companyId')) ligada, left(w->'items'->0->>'text', 60) texto
  FROM tenant_settings s, jsonb_array_elements(s."welcomeMessages") w LEFT JOIN companies c ON c.id = w->>'companyId'
 WHERE s."tenantId" = :'tenant';

-- separar.sh troca a linha abaixo por COMMIT no --apply
:fim;
