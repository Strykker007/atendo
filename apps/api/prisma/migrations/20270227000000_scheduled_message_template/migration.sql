-- Template aprovado em mensagem agendada (docs/agendamento-de-mensagens.md#template). Só aditivo.
ALTER TABLE "scheduled_messages" ADD COLUMN "template" JSONB;
