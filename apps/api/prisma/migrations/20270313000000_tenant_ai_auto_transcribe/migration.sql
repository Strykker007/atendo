-- Transcrição automática dos áudios que a IA lê (docs/transcricao-de-audio.md#transcrição-automática-para-a-ia).
-- Aditiva: coluna com padrão false (desligada); a API anterior a ignora.
ALTER TABLE "tenants" ADD COLUMN "aiAutoTranscribe" BOOLEAN NOT NULL DEFAULT false;
