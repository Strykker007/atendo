-- Junção Extra Popular (matriz) + Farmácia Mega Popular (filial) — 03/12/2026
-- Leia o LEIAME.md desta pasta antes. Rode SÓ pelo juntar.sh (simulação por padrão).
--
--   Extra Popular          f2a85acb-ec1d-4277-bb42-a31bdda56595  (admin extrapopular.admje@gmail.com)  → fica
--   Farmácia Mega Popular  c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa  (admin farmaciamegapopular.adm@gmail.com) → vira filial
--
-- Nada é apagado. O que colidiria com algo da Extra (e a cobrança da Mega) fica no cliente
-- antigo, intacto. Uma transação só: qualquer conferência que falhe desfaz tudo.

\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '10min';

-- ───────────── 0. conferências do ponto de partida ─────────────
DO $$
DECLARE
  E constant text := 'f2a85acb-ec1d-4277-bb42-a31bdda56595';
  M constant text := 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';
BEGIN
  IF (SELECT count(*) FROM tenants WHERE id IN (E, M)) <> 2 THEN RAISE EXCEPTION 'os dois clientes precisam existir'; END IF;
  IF EXISTS (SELECT 1 FROM companies WHERE "tenantId" IN (E, M)) THEN RAISE EXCEPTION 'já existem unidades: a junção já rodou?'; END IF;
  IF (SELECT count(*) FROM whatsapp_numbers WHERE "tenantId" = M AND "deletedAt" IS NULL) <> 4 THEN RAISE EXCEPTION 'esperava 4 números na Mega'; END IF;
  IF (SELECT count(*) FROM whatsapp_numbers WHERE "tenantId" = E AND "deletedAt" IS NULL) <> 1 THEN RAISE EXCEPTION 'esperava 1 número na Extra'; END IF;
  IF (SELECT count(*) FROM business_schedules WHERE "tenantId" = E) <> 0 THEN RAISE EXCEPTION 'a Extra ganhou um quadro de horário: rever o passo 2'; END IF;
  IF (SELECT count(*) FROM business_schedules WHERE "tenantId" = M) <> 1 THEN RAISE EXCEPTION 'esperava 1 quadro de horário na Mega'; END IF;
END $$;

-- foto de antes: linhas por tabela de cada cliente
CREATE TEMP TABLE _antes (tabela text PRIMARY KEY, extra bigint, mega bigint) ON COMMIT DROP;
DO $$
DECLARE t text; e bigint; m bigint;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenantId' LOOP
    EXECUTE format('SELECT count(*) FILTER (WHERE "tenantId" = %L), count(*) FILTER (WHERE "tenantId" = %L) FROM %I',
      'f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa', t) INTO e, m;
    INSERT INTO _antes VALUES (t, e, m);
  END LOOP;
END $$;

-- equipe de cada lado (antes de mover), para o vínculo com a unidade no passo 7
CREATE TEMP TABLE _equipe ON COMMIT DROP AS
  SELECT id, CASE WHEN "tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595' THEN 'extra' ELSE 'mega' END AS lado
  FROM users
  WHERE "tenantId" IN ('f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa') AND role <> 'tenant_admin';

-- ───────────── 1. unidades: matriz e filial; cada número na sua ─────────────
INSERT INTO companies (id, "tenantId", name, cnpj, description, "updatedAt") VALUES
  ('13d6a6f0-f167-411b-a73e-f2a12e34a3d1', 'f2a85acb-ec1d-4277-bb42-a31bdda56595', 'Farmácia Extra Popular', NULL, 'Matriz', now()),
  ('e006ec0e-b9ae-4aee-92a1-27ad88a202d3', 'f2a85acb-ec1d-4277-bb42-a31bdda56595', 'Farmácia Mega Popular', '61178462000198', 'Filial (incorporada em 03/12/2026)', now());
-- inclusive números excluídos: o histórico deles nos relatórios fica na unidade certa
UPDATE whatsapp_numbers SET "companyId" = '13d6a6f0-f167-411b-a73e-f2a12e34a3d1' WHERE "tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595';
UPDATE whatsapp_numbers SET "companyId" = 'e006ec0e-b9ae-4aee-92a1-27ad88a202d3' WHERE "tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';

-- ───────────── 2. horário: o quadro da Mega passa a ser dos números dela ─────────────
-- Hoje os números da Mega usam o quadro padrão dela; a Extra não tem quadro (sempre aberto).
-- Sem padrão no cliente junto, a Extra segue sempre aberta e a Mega segue com o horário dela.
UPDATE business_schedules SET name = 'Horário Mega Popular', "isDefault" = false, "updatedAt" = now()
  WHERE "tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';
UPDATE whatsapp_numbers SET "scheduleId" = (SELECT id FROM business_schedules WHERE "tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa')
  WHERE "tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa' AND "scheduleId" IS NULL;

-- ───────────── 3. nomes que ficariam iguais ─────────────
-- Perfis da Mega mantêm as permissões e a equipe dela; viram perfis próprios ("Gerente (Mega)").
UPDATE access_profiles SET name = name || ' (Mega)', "systemRole" = NULL, "isSystem" = false, "updatedAt" = now()
  WHERE "tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';
-- Fluxos e pastas de respostas rápidas com o mesmo nome da Extra: só ganham o sufixo
UPDATE flows f SET name = f.name || ' (Mega)', "updatedAt" = now()
  WHERE f."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa'
    AND EXISTS (SELECT 1 FROM flows x WHERE x."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595' AND x.name = f.name);
UPDATE quick_reply_folders f SET name = f.name || ' (Mega)'
  WHERE f."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa'
    AND EXISTS (SELECT 1 FROM quick_reply_folders x WHERE x."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595' AND x.name = f.name);

-- ───────────── 4. motivos de encerramento iguais: o histórico da Mega usa o da Extra ─────────────
-- (os 9 da Mega com o mesmo nome ficam no cliente antigo, sem uso; os outros 12 vêm no passo 6)
UPDATE conversations c SET "lastCloseReasonId" = e.id
  FROM close_reasons m JOIN close_reasons e ON e.name = m.name AND e."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
  WHERE m."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa' AND c."lastCloseReasonId" = m.id;
UPDATE conversation_events ev SET "closeReasonId" = e.id
  FROM close_reasons m JOIN close_reasons e ON e.name = m.name AND e."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
  WHERE m."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa' AND ev."closeReasonId" = m.id;

-- ───────────── 5. contatos com o mesmo telefone nos dois (Ana Paula e Matheus) ─────────────
-- O telefone é único no cliente: o histórico do contato da Mega passa para o da Extra; a ficha
-- vazia da Mega fica no cliente antigo.
CREATE TEMP TABLE _dup ON COMMIT DROP AS
  SELECT m.id AS mega, e.id AS extra FROM contacts m
  JOIN contacts e ON e.phone = m.phone AND e."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
  WHERE m."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';
DO $$
DECLARE t text; n bigint;
BEGIN
  IF (SELECT count(*) FROM _dup) <> 2 THEN RAISE EXCEPTION 'esperava 2 contatos repetidos, achei %', (SELECT count(*) FROM _dup); END IF;
  FOREACH t IN ARRAY ARRAY['appointments','audit_logs','budgets','campaign_targets','contact_attributes','contact_tags','conversation_usage','conversations','sales','scheduled_messages','secure_media','survey_responses'] LOOP
    EXECUTE format('UPDATE %I x SET "contactId" = d.extra FROM _dup d WHERE x."contactId" = d.mega', t);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE NOTICE 'contato repetido · % → %', t, n; END IF;
  END LOOP;
END $$;

-- ───────────── 6. mover tudo para a Extra ─────────────
-- quanto saiu da Mega em cada tabela: é o que a conferência do passo 9 cobra, linha a linha
CREATE TEMP TABLE _movido (tabela text PRIMARY KEY, n bigint NOT NULL) ON COMMIT DROP;
-- Cobrança e configuração única por cliente ficam na Mega (ver LEIAME): assinatura, faturas,
-- contadores de uso, chave de IA, configurações gerais. Em toda tabela com restrição de
-- unicidade por cliente, o que colidir com a Extra também fica (e é conferido no passo 8).
DO $$
DECLARE
  E constant text := 'f2a85acb-ec1d-4277-bb42-a31bdda56595';
  M constant text := 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';
  fica constant text[] := ARRAY['subscriptions','invoices','activation_charges','plan_overrides','payment_gateways',
    'company_subscriptions','discount_grants','finance_entries','partner_commissions','ai_credentials',
    'ai_credit_wallets','ai_credit_purchases','usage_counters','usage_alerts','tenant_settings',
    'scheduling_settings','meta_cost_daily',
    -- acompanha o chat (passo 6b): a do chat de suporte da Mega fica com ele
    'internal_messages'];
  t text; cond text; n bigint;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'tenantId' AND table_name <> ALL (fica) ORDER BY 1 LOOP
    SELECT string_agg(format('NOT EXISTS (SELECT 1 FROM %I x WHERE x."tenantId" = %L AND %s)', t, E,
             coalesce((SELECT string_agg(format('x.%I = %I.%I', a.attname, t, a.attname), ' AND ')
                       FROM unnest(ix.indkey) k JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k
                       WHERE a.attname <> 'tenantId'), 'true')), ' AND ')
      INTO cond
      FROM pg_index ix
      WHERE ix.indrelid = format('public.%I', t)::regclass AND ix.indisunique AND NOT ix.indisprimary
        AND EXISTS (SELECT 1 FROM unnest(ix.indkey) k JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k WHERE a.attname = 'tenantId');
    EXECUTE format('UPDATE %I SET "tenantId" = %L WHERE "tenantId" = %L', t, E, M) || coalesce(' AND ' || cond, '');
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO _movido VALUES (t, n);
    IF n > 0 THEN RAISE NOTICE 'movido · % → %', t, n; END IF;
  END LOOP;
END $$;
-- 6b. mensagens do chat interno vão junto com o chat
DO $$
DECLARE n bigint;
BEGIN
  UPDATE internal_messages im SET "tenantId" = c."tenantId"
    FROM internal_chats c
    WHERE im."chatId" = c.id AND im."tenantId" = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa' AND c."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO _movido VALUES ('internal_messages', n);
  IF n > 0 THEN RAISE NOTICE 'movido · internal_messages → %', n; END IF;
END $$;

-- ───────────── 7. equipe: cada um continua vendo só a sua loja ─────────────
-- Sem vínculo a pessoa veria as duas. Admins ficam sem vínculo (veem tudo e trocam pelo seletor).
-- Para liberar alguém para as duas: Configurações → Equipe → editar → Empresas.
INSERT INTO user_companies ("userId", "companyId")
  SELECT id, CASE lado WHEN 'extra' THEN '13d6a6f0-f167-411b-a73e-f2a12e34a3d1' ELSE 'e006ec0e-b9ae-4aee-92a1-27ad88a202d3' END FROM _equipe;

-- ───────────── 8. o cliente antigo fica identificado ─────────────
UPDATE tenants SET name = 'Farmácia Mega Popular (incorporada à Extra Popular em 03/12/2026)', "updatedAt" = now()
  WHERE id = 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa';

-- ───────────── 9. conferências do resultado ─────────────
CREATE TEMP TABLE _depois ON COMMIT DROP AS SELECT tabela, 0::bigint AS extra, 0::bigint AS mega FROM _antes;
DO $$
DECLARE t text; e bigint; m bigint;
BEGIN
  FOR t IN SELECT tabela FROM _antes LOOP
    EXECUTE format('SELECT count(*) FILTER (WHERE "tenantId" = %L), count(*) FILTER (WHERE "tenantId" = %L) FROM %I',
      'f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa', t) INTO e, m;
    UPDATE _depois SET extra = e, mega = m WHERE tabela = t;
  END LOOP;
END $$;

DO $$
DECLARE r record;
  -- o que pode sobrar no cliente antigo, e quanto (null = cobrança/config única: tudo o que havia)
  sobra constant jsonb := '{"close_reasons":9,"contacts":2,"ignored_contacts":1,"internal_chats":1}';
  fica constant text[] := ARRAY['subscriptions','invoices','activation_charges','plan_overrides','payment_gateways',
    'company_subscriptions','discount_grants','finance_entries','partner_commissions','ai_credentials',
    'ai_credit_wallets','ai_credit_purchases','usage_counters','usage_alerts','tenant_settings',
    'scheduling_settings','meta_cost_daily'];
BEGIN
  FOR r IN SELECT a.tabela, a.extra AS e0, a.mega AS m0, d.extra AS e1, d.mega AS m1, coalesce(mv.n, 0) AS mov
           FROM _antes a JOIN _depois d USING (tabela) LEFT JOIN _movido mv USING (tabela) LOOP
    -- Mega: nada do que havia some — ou foi movido (o UPDATE só troca o tenantId: está na Extra) ou
    -- ficou. Linha nova que chegou antes do passo 6 é movida junto (mov > m0 - m1, tudo bem); a que
    -- chegou depois fica na Mega e a conferência de sobras abaixo pega: desfaz, é só rodar de novo.
    IF r.m1 + r.mov < r.m0 THEN
      RAISE EXCEPTION '% na Mega: tinha %, saíram %, ficaram % — sumiu linha', r.tabela, r.m0, r.mov, r.m1; END IF;
    -- Extra: recebe tudo o que saiu; a diferença além disso é movimento ao vivo dela (só informa)
    IF r.e1 < r.e0 + r.mov - 50 THEN
      RAISE EXCEPTION '% na Extra: tinha %, recebeu %, ficou com %', r.tabela, r.e0, r.mov, r.e1; END IF;
    IF r.e1 <> r.e0 + r.mov + (CASE WHEN r.tabela = 'companies' THEN 2 ELSE 0 END) THEN
      RAISE NOTICE '% na Extra: % a mais que o esperado (movimento ao vivo)', r.tabela, r.e1 - (r.e0 + r.mov); END IF;
    IF r.tabela = 'internal_messages' THEN
      CONTINUE; -- conferida abaixo pelo chat
    ELSIF r.tabela = ANY (fica) THEN
      IF r.m1 <> r.m0 THEN RAISE EXCEPTION '% (fica na Mega) mudou: % → %', r.tabela, r.m0, r.m1; END IF;
    ELSIF r.m1 <> coalesce((sobra ->> r.tabela)::bigint, 0) THEN
      RAISE EXCEPTION '% ficou com % linha(s) na Mega (esperado %; entrou algo durante a junção? rode de novo)', r.tabela, r.m1, coalesce((sobra ->> r.tabela)::bigint, 0);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM internal_messages im JOIN internal_chats c ON c.id = im."chatId" WHERE im."tenantId" <> c."tenantId"
             AND c."tenantId" IN ('f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa')) THEN
    RAISE EXCEPTION 'mensagem do chat interno separada do chat'; END IF;
  IF (SELECT count(*) FROM whatsapp_numbers WHERE "tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595' AND "deletedAt" IS NULL AND "companyId" IS NOT NULL) <> 5 THEN
    RAISE EXCEPTION 'esperava 5 números com unidade na Extra'; END IF;
  IF EXISTS (SELECT 1 FROM conversations c JOIN contacts k ON k.id = c."contactId" WHERE c."tenantId" <> k."tenantId"
             AND c."tenantId" IN ('f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa')) THEN
    RAISE EXCEPTION 'conversa apontando para contato de outro cliente'; END IF;
  IF EXISTS (SELECT 1 FROM conversations c JOIN whatsapp_numbers n ON n.id = c."numberId" WHERE c."tenantId" <> n."tenantId"
             AND c."tenantId" IN ('f2a85acb-ec1d-4277-bb42-a31bdda56595', 'c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa')) THEN
    RAISE EXCEPTION 'conversa apontando para número de outro cliente'; END IF;
  IF EXISTS (SELECT 1 FROM conversations c JOIN close_reasons cr ON cr.id = c."lastCloseReasonId" WHERE c."tenantId" <> cr."tenantId"
             AND c."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595') THEN
    RAISE EXCEPTION 'conversa apontando para motivo de outro cliente'; END IF;
  IF EXISTS (SELECT 1 FROM users u JOIN access_profiles p ON p.id = u."profileId" WHERE u."tenantId" <> p."tenantId"
             AND u."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595') THEN
    RAISE EXCEPTION 'pessoa com perfil de outro cliente'; END IF;
END $$;

\echo ''
\echo '── linhas por tabela (antes → depois) ──'
SELECT a.tabela, a.extra || ' + ' || a.mega AS antes_extra_mais_mega, d.extra AS extra_depois, d.mega AS fica_na_mega
  FROM _antes a JOIN _depois d USING (tabela) WHERE a.extra + a.mega > 0 ORDER BY 1;

\if :{?aplicar}
COMMIT;
\echo '✔ junção confirmada'
\else
ROLLBACK;
\echo '▶ SIMULAÇÃO: tudo desfeito. Para gravar: juntar.sh --apply'
\endif
