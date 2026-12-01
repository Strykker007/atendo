import { Processor } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import type { InboundMessage } from '@atendo/shared';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { InboundService } from '../conversations/inbound.service';
import { NumbersService } from './numbers.service';
import { ProviderRegistry } from './providers/provider.registry';
import { HistoryMediaJob, QUEUE_HISTORY_MEDIA } from '../conversations/history-sync.service';

/**
 * Mídia do histórico, uma por vez e fora da requisição. Mídia antiga pode já ter saído do
 * servidor do WhatsApp: aí a bolha fica "indisponível", igual a uma recebida que falhou.
 */
@Processor(QUEUE_HISTORY_MEDIA, { concurrency: 2 })
export class HistoryMediaProcessor extends TrackedWorkerHost<HistoryMediaJob> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: NumbersService,
    private readonly registry: ProviderRegistry,
    private readonly storage: StorageService,
    private readonly inbound: InboundService,
  ) {
    super(QUEUE_HISTORY_MEDIA);
  }

  protected async handle(job: Job<HistoryMediaJob>) {
    const m = await this.prisma.message.findUnique({
      where: { id: job.data.messageId },
      select: { id: true, numberId: true, mediaUrl: true, mediaMime: true, mediaName: true, raw: true, conversation: { select: { tenantId: true } } },
    });
    if (!m?.numberId || m.mediaUrl) return;
    const tenantId = m.conversation.tenantId;
    try {
      const ctx = await this.numbers.context(m.numberId);
      // o provider só lê a mídia e o payload cru (key) — o resto do InboundMessage não importa aqui
      const msg = { media: { mimeType: m.mediaMime ?? undefined, fileName: m.mediaName ?? undefined }, raw: m.raw } as unknown as InboundMessage;
      const media = await this.registry.get(ctx.provider).fetchMedia(ctx, msg);
      if (!media) throw new Error('o provider não devolveu o arquivo');
      const key = this.storage.makeKey(tenantId, media.mimeType, media.fileName);
      await this.storage.put(key, media.data, media.mimeType);
      await this.inbound.attachMedia(m.id, tenantId, key, media.mimeType, media.fileName);
    } catch (err) {
      await this.inbound.mediaFailed(m.id, tenantId, err instanceof Error ? err.message : String(err));
    }
  }
}
