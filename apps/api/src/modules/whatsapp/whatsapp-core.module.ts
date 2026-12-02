import { Module } from '@nestjs/common';
import { MetaProvider } from './providers/meta.provider';
import { EvolutionProvider } from './providers/evolution.provider';
import { ProviderRegistry } from './providers/provider.registry';
import { NumbersService } from './numbers.service';
import { SendPacer } from './send-pacer';

/**
 * Núcleo do WhatsApp: os adapters (Meta/Evolution), o registro deles, o `NumbersService` (contexto,
 * templates, ações no provider) e o ritmo de envio. Não depende de conversas, fluxos nem agenda —
 * quem precisa só disto importa este módulo, e não o WhatsAppModule (processadores de fila e
 * webhooks, que dependem de conversas). Fase 3 do docs/plano-arquitetura.md.
 */
@Module({
  providers: [MetaProvider, EvolutionProvider, ProviderRegistry, NumbersService, SendPacer],
  exports: [MetaProvider, EvolutionProvider, ProviderRegistry, NumbersService, SendPacer],
})
export class WhatsAppCoreModule {}
