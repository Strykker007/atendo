-- Avisos de cobrança pausados (docs/05-planos-e-cobranca.md#pausar-avisos-de-cobrança). Aditiva.
ALTER TABLE "platform_settings" ADD COLUMN "billingNoticesPaused" BOOLEAN NOT NULL DEFAULT true;
