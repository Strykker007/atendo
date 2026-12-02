-- Menções em grupo (docs/grupos.md#menções). Aditiva: coluna opcional e coluna com padrão
-- (Postgres 11+ não reescreve a tabela de mensagens para um DEFAULT constante).
ALTER TABLE "whatsapp_numbers" ADD COLUMN "waLid" TEXT;
ALTER TABLE "messages" ADD COLUMN "mentionsMe" BOOLEAN NOT NULL DEFAULT false;
