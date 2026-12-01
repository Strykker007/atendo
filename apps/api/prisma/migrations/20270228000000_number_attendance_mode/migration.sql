-- Modo de atendimento por número (docs/contatos-isentos.md#modo-do-número). Só aditivo: o padrão
-- `normal` e `freeReported = false` deixam tudo como estava; a API anterior ignora as colunas.
CREATE TYPE "NumberAttendanceMode" AS ENUM ('normal', 'exempt', 'free', 'free_reported');
ALTER TABLE "whatsapp_numbers" ADD COLUMN "attendanceMode" "NumberAttendanceMode" NOT NULL DEFAULT 'normal';
ALTER TABLE "conversations" ADD COLUMN "freeReported" BOOLEAN NOT NULL DEFAULT false;
