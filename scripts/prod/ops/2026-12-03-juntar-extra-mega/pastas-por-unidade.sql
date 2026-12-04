-- Respostas rápidas por unidade depois da junção Extra + Mega (docs/respostas-rapidas.md#pasta-por-unidade).
-- Rodar DEPOIS do deploy com a migration 20270306000000_quick_reply_folder_company.
-- Origem de cada pasta conferida no backup antes-juntar-extra-mega-20261203-1956.dump.
-- Idempotente; só mexe em quick_reply_folders.companyId do cliente Extra.
BEGIN;

-- vieram da Mega: Pix "Ana Paula", "Mega Farma", tabela de preços da Mega
UPDATE quick_reply_folders SET "companyId" = 'e006ec0e-b9ae-4aee-92a1-27ad88a202d3'
 WHERE "tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
   AND id IN ('d2c338cc-9ed5-40bb-bfc7-25f66bfae7a5',  -- PREÇOS DE PRODUTOS
              'f2bebaec-a6ea-4f6a-b012-9f7b91b21376',  -- Respostas Rápidas (Clique Aqui)
              '0c20677b-aa80-4d90-ad8b-ac44df939d04',  -- HELIK
              'a6f2ba6c-1944-425d-95e4-e11e5a524e6d',  -- MANIPULADOS
              '5d1502cc-7d50-43f8-973e-7dccb27d9ca3'); -- INDICAÇÕES (Mega)

-- já eram da Extra: Pix CNPJ JE Comércio, "Farmácia Extra Popular agradece"
UPDATE quick_reply_folders SET "companyId" = '13d6a6f0-f167-411b-a73e-f2a12e34a3d1'
 WHERE "tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
   AND id IN ('5e749cf4-b07a-467c-98df-852f8d25057d',  -- Atendimento
              'e1d38c5d-8249-4e1e-b8c4-fd4d1bef2d33',  -- INDICAÇÕES
              '04cb0e26-4f54-47aa-927e-b791f8b8dfcb',  -- oferta do dia
              '3b3bc940-176e-4b62-8084-9b8e8660339e'); -- OFERTAS kit

-- conferência: esperado Mega 5 pastas, Extra 4, geral 0 (pasta criada depois disto fica geral)
SELECT coalesce(c.name, '(todas as unidades)') AS unidade, count(*) AS pastas, string_agg(f.name, ' | ' ORDER BY f.position) AS nomes
  FROM quick_reply_folders f LEFT JOIN companies c ON c.id = f."companyId"
 WHERE f."tenantId" = 'f2a85acb-ec1d-4277-bb42-a31bdda56595'
 GROUP BY 1 ORDER BY 1;

COMMIT;
