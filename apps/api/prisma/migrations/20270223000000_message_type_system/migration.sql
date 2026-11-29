-- Linha de aviso na conversa (entrou/saiu/adicionou no grupo — docs/grupos.md). Só aditivo.
ALTER TYPE "MessageType" ADD VALUE IF NOT EXISTS 'system';
