-- Tempo de cada palavra da transcrição de áudio (docs/transcricao-de-audio.md#palavra-que-está-tocando).
-- Aditiva: coluna opcional; a API anterior a ignora.
ALTER TABLE "messages" ADD COLUMN "transcriptWords" JSONB;
