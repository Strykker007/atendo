-- Agente de IA: modo de leitura dos documentos (docs/agente-ia.md#documento-inteiro).
-- Aditiva: coluna nova com padrão 'search' (comportamento de antes); a API anterior a ignora.
ALTER TABLE "ai_agents" ADD COLUMN "docsMode" TEXT NOT NULL DEFAULT 'search';
